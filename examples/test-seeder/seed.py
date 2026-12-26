#!/usr/bin/env python3
"""Seeder local de teste para o Tunio.

Cria um torrent pequeno e 100% lícito (dois tons WAV gerados na hora), sobe um
tracker HTTP mínimo e semeia os arquivos em 127.0.0.1. Serve para testar o
fluxo completo de torrent do Tunio sem depender de fontes externas:

    metadados -> seleção de arquivos de áudio -> download -> Biblioteca -> player

Requisitos: Python 3.8+ e libtorrent (`pip install libtorrent` ou o pacote
`python-libtorrent` da sua distribuição).

Uso (deixe rodando em um terminal):

    python3 examples/test-seeder/seed.py

No Tunio: Buscar (ou Downloads) -> Novo magnet -> cole

    http://127.0.0.1:7021/test.torrent

O download deve concluir em segundos (~2 MB), as duas faixas aparecem na
Biblioteca e podem ser tocadas na hora. Pressione Ctrl+C para encerrar.

Variáveis opcionais: HOST (127.0.0.1), HTTP_PORT (7021), BT_PORT (6881),
DATA_DIR (pasta de trabalho; padrão: <tmp>/tunio-test-seeder).
"""

from __future__ import annotations

import http.server
import math
import os
import shutil
import socket
import struct
import sys
import tempfile
import threading
import time
import urllib.parse
import wave

try:
    import libtorrent as lt
except ImportError:  # pragma: no cover
    sys.exit(
        "libtorrent não encontrado. Instale com: pip install libtorrent\n"
        "(ou use o pacote python-libtorrent da sua distribuição)"
    )

HOST = os.environ.get("HOST", "127.0.0.1")
HTTP_PORT = int(os.environ.get("HTTP_PORT", "7021"))
BT_PORT = int(os.environ.get("BT_PORT", "6881"))
DATA_DIR = os.environ.get("DATA_DIR", os.path.join(tempfile.gettempdir(), "tunio-test-seeder"))

ALBUM_NAME = "Tunio Teste - Tons"
TRACKS = [
    ("Tunio Teste - 01 Tom 440 Hz.wav", 440.0, 12.0),
    ("Tunio Teste - 02 Tom 660 Hz.wav", 660.0, 9.0),
]


# ---------------------------------------------------------------------------
# Áudio de teste (tons puros com envelope suave, para não estalar)
# ---------------------------------------------------------------------------

def write_tone(path: str, frequency: float, seconds: float, sample_rate: int = 44100) -> None:
    frames = int(seconds * sample_rate)
    fade = int(0.05 * sample_rate)
    pcm = bytearray()
    for i in range(frames):
        envelope = min(1.0, i / fade, (frames - 1 - i) / fade)
        value = int(0.32 * 32767 * envelope * math.sin(2 * math.pi * frequency * i / sample_rate))
        pcm += struct.pack("<h", value)
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sample_rate)
        w.writeframes(bytes(pcm))


# ---------------------------------------------------------------------------
# Tracker HTTP mínimo (BEP 3) + servidor do .torrent
# ---------------------------------------------------------------------------

def compact_peer(ip: str, port: int) -> bytes:
    return socket.inet_aton(ip) + struct.pack("!H", port)


def bencode_bytes(data: bytes) -> bytes:
    return str(len(data)).encode() + b":" + data


def bencode_int(value: int) -> bytes:
    return b"i" + str(value).encode() + b"e"


def announce_response(peer: bytes, peer_id: bytes) -> bytes:
    # d 8:complete 1 10:incomplete 0 8:interval 15 12:min interval 10
    #   5:peers <6 bytes> 7:peer id <20 bytes> e
    return (
        b"d"
        + b"8:complete" + bencode_int(1)
        + b"10:incomplete" + bencode_int(0)
        + b"8:interval" + bencode_int(15)
        + b"12:min interval" + bencode_int(10)
        + b"5:peers" + bencode_bytes(peer)
        + b"7:peer id" + bencode_bytes(peer_id)
        + b"e"
    )


def make_handler(torrent_bytes: bytes, peer: bytes, peer_id: bytes):
    class Handler(http.server.BaseHTTPRequestHandler):
        server_version = "TunioTestSeeder/1.0"

        def _send(self, status: int, content_type: str, body: bytes) -> None:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def do_HEAD(self):  # noqa: N802
            self.do_GET()

        def do_GET(self):  # noqa: N802
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            if path == "/announce":
                self._send(200, "text/plain", announce_response(peer, peer_id))
                return
            if path == "/scrape":
                # Scrape vazio (d5:filesdee) — o Tunio só usa announce.
                self._send(200, "text/plain", b"d5:filesdee")
                return
            if path == "/test.torrent":
                self._send(200, "application/x-bittorrent", torrent_bytes)
                return
            if path == "/":
                body = (
                    "Seeder local de teste do Tunio\n\n"
                    f"Torrent:  http://{HOST}:{HTTP_PORT}/test.torrent\n"
                    f"Tracker:  http://{HOST}:{HTTP_PORT}/announce\n"
                    f"Par (seed): {HOST}:{BT_PORT}\n\n"
                    "No Tunio: Novo magnet -> cole a URL do torrent acima.\n"
                ).encode("utf-8")
                self._send(200, "text/plain; charset=utf-8", body)
                return
            self._send(404, "text/plain", b"not found")

        def log_message(self, fmt, *args):  # silencia o log padrão
            pass

    return Handler


# ---------------------------------------------------------------------------
# Principal
# ---------------------------------------------------------------------------

def main() -> None:
    try:
        sys.stdout.reconfigure(line_buffering=True)
    except Exception:
        pass
    if os.path.isdir(DATA_DIR):
        shutil.rmtree(DATA_DIR)
    seed_root = os.path.join(DATA_DIR, "seed")
    album_dir = os.path.join(seed_root, ALBUM_NAME)
    os.makedirs(album_dir, exist_ok=True)

    print("Gerando faixas de teste (tons WAV)...")
    for name, freq, seconds in TRACKS:
        write_tone(os.path.join(album_dir, name), freq, seconds)

    # Cria o .torrent (piece size padrão do libtorrent para arquivos pequenos).
    files = lt.list_files(album_dir)
    creator = lt.create_torrent(files)
    creator.add_tracker(f"http://{HOST}:{HTTP_PORT}/announce")
    creator.set_comment("Torrent de teste do Tunio (tons WAV gerados localmente)")
    lt.set_piece_hashes(creator, seed_root)
    torrent_dict = creator.generate()
    torrent_bytes = lt.bencode(torrent_dict)

    torrent_path = os.path.join(DATA_DIR, "test.torrent")
    with open(torrent_path, "wb") as f:
        f.write(torrent_bytes)

    info = lt.torrent_info(torrent_path)
    info_hash = str(info.info_hashes().v1)
    peer_id = b"-TN0001-" + os.urandom(12)
    peer = compact_peer(HOST, BT_PORT)

    # Sobe o servidor HTTP (tracker + .torrent).
    httpd = http.server.ThreadingHTTPServer(
        (HOST, HTTP_PORT), make_handler(torrent_bytes, peer, peer_id)
    )
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    # Sessão de seeding (sem DHT/LSD/UPnP: tudo em localhost, via tracker).
    session = lt.session(
        {
            "listen_interfaces": f"{HOST}:{BT_PORT}",
            "enable_dht": False,
            "enable_lsd": False,
            "enable_upnp": False,
            "enable_natpmp": False,
            "allow_multiple_connections_per_ip": True,
            "alert_mask": 0,
        }
    )
    params = lt.add_torrent_params()
    params.ti = info
    params.save_path = seed_root
    params.flags = lt.torrent_flags.seed_mode
    handle = session.add_torrent(params)
    handle.resume()

    print("")
    print("=" * 64)
    print("  Seeder local do Tunio no ar")
    print("=" * 64)
    print(f"  Arquivos:  {album_dir}")
    print(f"  Torrent:   http://{HOST}:{HTTP_PORT}/test.torrent")
    print(f"  Info hash: {info_hash}")
    print(f"  Seeding:   {HOST}:{BT_PORT}")
    print("")
    print("  No Tunio: Novo magnet -> cole a URL do torrent acima.")
    print("  Pressione Ctrl+C para encerrar.")
    print("")

    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        print("\nEncerrando seeder...")
    finally:
        httpd.shutdown()
        httpd.server_close()
        session.remove_torrent(handle)


if __name__ == "__main__":
    main()
