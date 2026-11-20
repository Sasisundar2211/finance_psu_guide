// Study material reader (CL-15, REQ-COURSE-03, DECISIONS.md D11.4/D15). Ported from the
// approved Django reader (templates/student/chapter_viewer.html on main). Changes:
// - one authorized GET through the CMS Worker (PSU.apiFetch: login + CURRENT nonce),
//   instead of a presigned URL; the bytes stay in memory and PDF.js gets the bytes;
// - `?preview=1` uses the owner-only private preview route (drafts), same reader.
// No download control and no blob:/object URL: the browser's own PDF viewer (with its
// Download button) is never used. No print control either (D70, client mandate 2026-11-20, restores
// D43 and supersedes D15 and the 9 November checklist's print permission): print shortcuts are refused,
// the page is hidden before printing and the print stylesheet leaves it out.
// Loaded as a module after /static/vendor/pdfjs-6.3.289/pdf.min.mjs (globalThis.pdfjsLib).
(function () {
  "use strict";
  const VENDOR = "/static/vendor/pdfjs-6.3.289/";
  const WORKER_SRC = VENDOR + "pdf.worker.min.mjs";
  // Decoders and data PDF.js loads only when a document needs them. Without these,
  // JPEG 2000 and JBIG2 (scanned papers) images render BLANK with no visible error, and
  // non-embedded fonts fall back to system fonts. The CSP has no 'wasm-unsafe-eval', so
  // PDF.js uses its pure-JavaScript fallbacks (*_nowasm_fallback.js) from the same folder.
  const DOCUMENT_OPTIONS = {
    isEvalSupported: false, // the CSP has no 'unsafe-eval'
    wasmUrl: VENDOR + "wasm/",
    standardFontDataUrl: VENDOR + "standard_fonts/",
    cMapUrl: VENDOR + "cmaps/",
    cMapPacked: true,
    iccUrl: VENDOR + "iccs/",
  };
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const ZOOM_STEP = 1.25;
  const MIN_SCALE = 0.25;
  const MAX_SCALE = 4;

  const $ = (id) => document.getElementById(id);
  const viewer = $("pdf-viewer");
  const stage = $("pdf-stage");
  const canvas = $("pdf-canvas");
  const pageText = $("pdf-text");
  const statusBox = $("pdf-status");
  const prevButton = $("pdf-prev");
  const nextButton = $("pdf-next");
  const zoomOutButton = $("pdf-zoom-out");
  const zoomInButton = $("pdf-zoom-in");
  const fullscreenButton = $("pdf-fullscreen");
  const pageNumLabel = $("pdf-page-num");
  const pageCountLabel = $("pdf-page-count");

  let pdfDoc = null;
  let pageNum = 1;
  let scale = 1;
  let rendering = false;
  let renderAgain = false;

  class ViewerError extends Error {}

  function showStatus(message, isError) {
    statusBox.hidden = false;
    statusBox.className = "alert d-print-none " + (isError ? "alert-danger" : "alert-secondary");
    statusBox.textContent = message;
  }

  function updateControls() {
    const loaded = pdfDoc !== null;
    prevButton.disabled = !loaded || pageNum <= 1;
    nextButton.disabled = !loaded || pageNum >= pdfDoc.numPages;
    zoomOutButton.disabled = !loaded || scale <= MIN_SCALE;
    zoomInButton.disabled = !loaded || scale >= MAX_SCALE;
    fullscreenButton.disabled = !loaded || typeof viewer.requestFullscreen !== "function";
    pageNumLabel.textContent = loaded ? String(pageNum) : "–";
    pageCountLabel.textContent = loaded ? String(pdfDoc.numPages) : "–";
  }

  // The route is fixed by the page; the id is only ever a validated UUID.
  function sourcePath() {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("id") || "";
    if (!UUID.test(id)) throw new ViewerError("This study material link is not valid.");
    return params.get("preview") === "1"
      ? `/api/admin/assets/${id}/preview`
      : `/api/assets/${id}/pdf`;
  }

  // One complete GET. A non-2xx answer is never read as PDF data.
  async function loadPdfBytes(path) {
    let response;
    try {
      response = await window.PSU.apiFetch(path);
    } catch {
      throw new ViewerError("Could not reach the server. Check your connection and reload the page.");
    }
    if (!response) return null; // login gone or displaced: the page is leaving
    if (response.status === 404) {
      throw new ViewerError("This document isn't available to your account. It may need course access.");
    }
    if (response.status === 403) throw new ViewerError("You do not have access to this study material.");
    if (!response.ok) {
      throw new ViewerError("The study material is temporarily unavailable. Please try again shortly.");
    }
    return new Uint8Array(await response.arrayBuffer());
  }

  // Render the current page/zoom from the in-memory document. A request that
  // arrives mid-render is coalesced, so two renders never share the canvas.
  // The canvas is a picture, so screen readers get the words of the current page here (D53-6). Only this page, set as
  // text, after the same authorized fetch. Scanned pages have no words, and the reader says so instead of staying silent.
  async function showPageText(page) {
    let lines = [];
    try {
      const content = await page.getTextContent();
      let line = "";
      for (const item of content.items) {
        line += item.str || "";
        if (item.hasEOL) { lines.push(line); line = ""; }
      }
      lines.push(line);
      lines = lines.map((t) => t.trim()).filter(Boolean);
    } catch {
      lines = [];
    }
    if (!lines.length) lines = ["This page has no readable text. It may be a scanned image."];
    pageText?.replaceChildren(...lines.map((text) => {
      const p = document.createElement("p");
      p.textContent = text;
      return p;
    }));
  }

  async function renderPage() {
    if (rendering) {
      renderAgain = true;
      return;
    }
    rendering = true;
    try {
      do {
        renderAgain = false;
        pageText?.replaceChildren(); // never leave another page's words under this page's number
        const page = await pdfDoc.getPage(pageNum);
        const viewport = page.getViewport({ scale });
        const ratio = window.devicePixelRatio || 1;
        canvas.width = Math.floor(viewport.width * ratio);
        canvas.height = Math.floor(viewport.height * ratio);
        canvas.style.width = Math.floor(viewport.width) + "px";
        canvas.setAttribute("aria-label", "Page " + pageNum + " of " + pdfDoc.numPages);
        await page.render({
          canvasContext: canvas.getContext("2d"),
          viewport,
          transform: ratio === 1 ? null : [ratio, 0, 0, ratio, 0, 0],
        }).promise;
        await showPageText(page);
      } while (renderAgain);
      statusBox.hidden = true;
    } catch {
      showStatus("This page could not be displayed. Try another page or reload.", true);
    } finally {
      rendering = false;
      updateControls();
    }
  }

  function goToPage(target) {
    if (!pdfDoc || target < 1 || target > pdfDoc.numPages) return;
    pageNum = target;
    updateControls();
    renderPage();
  }

  function zoomBy(factor) {
    if (!pdfDoc) return;
    scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * factor));
    updateControls();
    renderPage();
  }

  prevButton.addEventListener("click", () => goToPage(pageNum - 1));
  nextButton.addEventListener("click", () => goToPage(pageNum + 1));
  zoomOutButton.addEventListener("click", () => zoomBy(1 / ZOOM_STEP));
  zoomInButton.addEventListener("click", () => zoomBy(ZOOM_STEP));

  fullscreenButton.addEventListener("click", async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await viewer.requestFullscreen();
    } catch {
      // Unsupported or refused: the reader keeps working as it was.
    }
  });
  document.addEventListener("fullscreenchange", () => {
    fullscreenButton.textContent = document.fullscreenElement ? "Exit fullscreen" : "Fullscreen";
  });

  // D70 (client mandate 2026-11-20; restores D43): the reader offers no print or download. Best-effort
  // deterrence only — the print stylesheet hides the rendered page, beforeprint hides the canvas from script
  // too (a page cannot cancel a print, only blank it), and Ctrl/⌘+P / Ctrl/⌘+S and the canvas context menu
  // ("Save image as…") are refused. Screenshots, OS-level capture and developer tools cannot be prevented by
  // a web page. Arrow keys, Tab and every other key are untouched.
  window.addEventListener("beforeprint", () => { canvas.hidden = true; });
  window.addEventListener("afterprint", () => { canvas.hidden = false; });
  document.addEventListener("keydown", (event) => {
    const key = String(event.key || "").toLowerCase();
    if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === "p" || key === "s")) event.preventDefault();
  });
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());

  async function start() {
    const pdfjsLib = globalThis.pdfjsLib;
    if (!pdfjsLib) {
      showStatus("The reader could not be loaded. Check your connection and reload the page.", true);
      return;
    }
    pdfjsLib.GlobalWorkerOptions.workerSrc = WORKER_SRC;
    try {
      const bytes = await loadPdfBytes(sourcePath());
      if (!bytes) return;
      pdfDoc = await pdfjsLib.getDocument({ data: bytes, ...DOCUMENT_OPTIONS }).promise;
      window.PSUAnalytics?.track("resource_open", new URLSearchParams(location.search).get("id"));   // D38-4 (opt-in only)
    } catch (error) {
      showStatus(
        error instanceof ViewerError
          ? error.message
          : "The study material could not be loaded. Please reload the page to try again.",
        true
      );
      return;
    }
    try {
      // Fit the first page to the reading area; every page then uses that zoom.
      const firstPage = await pdfDoc.getPage(1);
      const fitWidth = (stage.clientWidth - 24) / firstPage.getViewport({ scale: 1 }).width;
      if (fitWidth > 0) scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, fitWidth));
    } catch {
      // Keep the default zoom; renderPage reports any real problem.
    }
    updateControls();
    renderPage();
  }

  updateControls();
  window.PSUReader = { ready: start() }; // lets tests await the load
})();
