// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
package com.krypton.pdfview

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** A PDF drawn with the system PdfRenderer; Android's WebView cannot show one. */
class KryptonPdfViewModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("KryptonPdfView")

    View(KryptonPdfView::class) {
      Events("onLoadError")
      Prop("uri") { view: KryptonPdfView, uri: String -> view.load(uri) }
      OnViewDestroys { view: KryptonPdfView -> view.release() }
    }
  }
}
