package app.tunio.desktop

import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // O Tunio usa sempre o tema escuro; os ícones das barras do sistema
    // precisam ser claros para ficarem legíveis sobre o fundo do aplicativo.
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = false
      isAppearanceLightNavigationBars = false
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    // O listener fica no contêiner pai (android.R.id.content), e não na
    // WebView: assim a própria WebView continua recebendo os insets do sistema
    // e calculando env(safe-area-inset-*) corretamente. A área ocupada pelo
    // teclado virtual (IME) vira padding inferior no contêiner, encolhendo a
    // WebView para que modais e campos fiquem visíveis acima do teclado.
    webView.post {
      val parent = webView.parent as? View ?: return@post
      ViewCompat.setOnApplyWindowInsetsListener(parent) { view, insets ->
        val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
        view.updatePadding(bottom = ime.bottom)
        ViewCompat.onApplyWindowInsets(view, insets)
      }
      ViewCompat.requestApplyInsets(parent)
    }
  }
}
