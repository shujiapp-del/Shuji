# Prueba de extremo a extremo de una llamada 1 a 1 entre dos personas de la sandbox.
# Uso: python3 scripts/qa/llamada-e2e.py <token_lucia> <token_dani> [base]
# Los tokens son las cookies de sesión de la demo (ver scripts/qa/README.md).
import sys, time
from playwright.sync_api import sync_playwright

tok_a, tok_b = sys.argv[1], sys.argv[2]
base = sys.argv[3] if len(sys.argv) > 3 else "http://127.0.0.1:4641"
host = base.split("//")[1].split(":")[0]
ARGS = ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"]

def status(page):
    el = page.query_selector("[role=dialog][aria-label='Llamada'] .call-status")
    return el.inner_text() if el else None

with sync_playwright() as pw:
    browser = pw.chromium.launch(args=ARGS)
    ca = browser.new_context(permissions=["microphone", "camera"])
    cb = browser.new_context(permissions=["microphone", "camera"])
    ca.add_cookies([{"name": "session", "value": tok_a, "domain": host, "path": "/"}])
    cb.add_cookies([{"name": "session", "value": tok_b, "domain": host, "path": "/"}])
    a, b = ca.new_page(), cb.new_page()
    a.goto(f"{base}/#/chat/dani.costa"); b.goto(f"{base}/#/")
    a.wait_for_selector("button[aria-label='Llamada de voz']", timeout=15000)
    a.click("button[aria-label='Llamada de voz']")
    b.wait_for_selector("text=Aceptar", timeout=20000)
    b.click("text=Aceptar")
    # La llamada está activa cuando el texto deja de ser «Conectando…» y empieza el cronómetro.
    t0 = time.time(); active = False
    while time.time() - t0 < 30:
        sa, sb = status(a), status(b)
        if sa and sb and ":" in sa and ":" in sb:
            active = True; break
        time.sleep(0.5)
    print("estado A:", status(a), "| estado B:", status(b), "| activa:", active)
    a.screenshot(path="/tmp/qa/shots/e2e-a.png"); b.screenshot(path="/tmp/qa/shots/e2e-b.png")
    a.click("button[aria-label='Colgar']") if a.query_selector("button[aria-label='Colgar']") else None
    time.sleep(1)
    browser.close()
    sys.exit(0 if active else 1)
