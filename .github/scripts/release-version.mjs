#!/usr/bin/env node
// Calcula a próxima versão do Tunio a partir dos commits convencionais
// (Conventional Commits) feitos desde a última tag `v*` e atualiza os arquivos
// de versão do projeto (package.json, tauri.conf.json e Cargo.toml).
//
// Uso:
//   BUMP=auto|patch|minor|major node .github/scripts/release-version.mjs
//
// Regras do modo `auto`:
//   - sem nenhuma tag `v*`: usa a versão que já está no repositório (ex.: 0.1.0);
//   - commits com `!:` ou `BREAKING CHANGE` no corpo -> major;
//   - commits `feat(...):` / `feat:` -> minor;
//   - qualquer outro commit desde a última tag -> patch;
//   - nenhum commit desde a última tag -> não cria release (tag e version vazias).
//
// Saída (gravada em $GITHUB_OUTPUT quando existir): tag=vX.Y.Z e version=X.Y.Z.

import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

const BUMP = (process.env.BUMP || "auto").trim().toLowerCase();
const VALID_BUMPS = new Set(["auto", "patch", "minor", "major"]);

function fail(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function setOutputs(tag, version) {
  const payload = `tag=${tag}\nversion=${version}\n`;
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, payload);
  console.log(payload.trim());
}

function parseVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) fail(`Versão semver inválida: "${version}"`);
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

function bumpVersion(version, kind) {
  const v = parseVersion(version);
  if (kind === "major") return `${v.major + 1}.0.0`;
  if (kind === "minor") return `${v.major}.${v.minor + 1}.0`;
  return `${v.major}.${v.minor}.${v.patch + 1}`;
}

function replaceFirst(file, pattern, next) {
  const before = readFileSync(file, "utf8");
  if (!pattern.test(before)) fail(`Não foi possível localizar a versão em ${file}`);
  const after = before.replace(pattern, `$1${next}$2`);
  writeFileSync(file, after);
  return before !== after;
}

function hasTag(tag) {
  try {
    git("rev-parse", "-q", "--verify", `refs/tags/${tag}`);
    return true;
  } catch {
    return false;
  }
}

function isReleaseCommitOf(sha, parentSha) {
  try {
    const subject = git("log", "-1", "--format=%s", sha);
    const parent = git("rev-parse", `${sha}^`);
    return parent === parentSha && /^chore\(release\):/.test(subject);
  } catch {
    return false;
  }
}

if (!VALID_BUMPS.has(BUMP)) fail(`Tipo de bump inválido: "${BUMP}" (use auto, patch, minor ou major)`);

const currentVersion = JSON.parse(readFileSync("package.json", "utf8")).version;
const head = git("rev-parse", "HEAD");

// Última tag de release (ordem semântica; tags antigas como v0.9.0 < v0.10.0).
const tags = git("tag", "--list", "v*", "--sort=-v:refname")
  .split("\n")
  .map((line) => line.trim())
  .filter(Boolean);
const lastTag = tags[0] || "";

// Reexecução do workflow (ou dispatch manual) para o mesmo ponto do histórico:
// - primeira release: a tag aponta diretamente para o commit atual;
// - releases seguintes: a tag aponta para o commit "chore(release): vX.Y.Z"
//   criado pela execução anterior (filho do commit atual).
// Nesses casos reutilizamos a tag existente em vez de pular o release.
if (lastTag) {
  try {
    const tagCommit = git("rev-parse", `${lastTag}^{commit}`);
    if (tagCommit === head || isReleaseCommitOf(tagCommit, head)) {
      console.log(`Tag ${lastTag} já corresponde a este push; reutilizando-a para (re)publicar os artefatos.`);
      setOutputs(lastTag, lastTag.replace(/^v/, ""));
      process.exit(0);
    }
  } catch {
    // Tag inacessível (ex.: histórico raso): segue o fluxo normal.
  }
}

// Commits desde a última tag (ou todos, quando ainda não há tag).
function commitsSince(tag) {
  const range = tag ? `${tag}..HEAD` : "HEAD";
  const raw = git("log", range, "--format=%s%x1f%b%x1e");
  return raw
    .split("\x1e")
    .map((record) => record.trim())
    .filter(Boolean)
    .map((record) => {
      const [subject = "", body = ""] = record.split("\x1f");
      return { subject: subject.trim(), body };
    });
}

let nextVersion = "";

if (BUMP === "auto") {
  if (!lastTag) {
    nextVersion = currentVersion;
    console.log(`Nenhuma tag v* encontrada; usando a versão atual do repositório: ${currentVersion}.`);
  } else {
    const commits = commitsSince(lastTag);
    if (commits.length === 0) {
      console.log(`Nenhum commit desde ${lastTag}; nenhum release será criado.`);
      setOutputs("", "");
      process.exit(0);
    }
    let kind = "patch";
    for (const commit of commits) {
      const breaking =
        /^[a-z]+(\([^)]*\))?!:/i.test(commit.subject) || /BREAKING[ -]CHANGE/i.test(commit.body);
      if (breaking) {
        kind = "major";
        break;
      }
      if (/^feat(\([^)]*\))?:/i.test(commit.subject)) kind = "minor";
    }
    nextVersion = bumpVersion(lastTag.replace(/^v/, ""), kind);
    console.log(`${commits.length} commit(s) desde ${lastTag}; incremento ${kind} -> v${nextVersion}.`);
  }
} else {
  const base = lastTag ? lastTag.replace(/^v/, "") : currentVersion;
  nextVersion = bumpVersion(base, BUMP);
  console.log(`Incremento manual "${BUMP}" sobre ${base} -> v${nextVersion}.`);
}

const nextTag = `v${nextVersion}`;
if (hasTag(nextTag)) {
  fail(`A tag ${nextTag} já existe; faça um novo commit antes de gerar outro release.`);
}

const updated = [
  replaceFirst("package.json", /^(\s*"version"\s*:\s*")[^"]+(")/m, nextVersion),
  replaceFirst("src-tauri/tauri.conf.json", /^(\s*"version"\s*:\s*")[^"]+(")/m, nextVersion),
  replaceFirst("src-tauri/Cargo.toml", /^(version\s*=\s*")[^"]+(")/m, nextVersion),
  // Mantém o pacote `tunio` do Cargo.lock na mesma versão (evita o lock
  // aparecer modificado em todo build local).
  replaceFirst(
    "src-tauri/Cargo.lock",
    /(\[\[package\]\]\nname = "tunio"\nversion = ")[^"]+(")/,
    nextVersion,
  ),
].some(Boolean);

console.log(
  updated
    ? `Arquivos de versão atualizados para ${nextVersion}.`
    : `Arquivos de versão já estavam em ${nextVersion}.`,
);

setOutputs(nextTag, nextVersion);
