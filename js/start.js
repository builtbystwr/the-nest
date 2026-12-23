import { DEMO } from "./config.js";

// The page's first script. On a computer the demo opens in a drawn
// iPhone: the app is made for a phone, and in there it runs as on one.
// A code beside it opens the demo on the visitor's own phone. Everywhere
// else, and in a household's own app, it goes straight in.
// The height rules out a phone held sideways.
const onComputer = matchMedia("(min-width: 700px) and (min-height: 500px) and (pointer: fine)").matches;
// null too when another site embeds the demo: that is not our frame
const inPhone = window.frameElement?.className === "phone";

if (DEMO && onComputer && window.top === window) {
  const phone = document.createElement("iframe");
  phone.className = "phone";
  phone.title = "The Nest";
  phone.src = "index.html";
  // the strip above the app, behind the drawn clock and battery
  const status = document.createElement("div");
  status.className = "status";
  phone.addEventListener("load", () => {
    phone.focus(); // for the scroll keys
    if (phone.contentDocument) dimWith(phone.contentDocument, status); // none if it failed to load
  });
  const glass = document.createElement("div");
  glass.className = "glass";
  glass.append(status, phone);
  const drawing = document.createElement("img");
  drawing.src = "assets/phone.svg";
  drawing.alt = "";
  const device = document.createElement("div");
  device.className = "device";
  device.append(glass, drawing);
  const scan = document.createElement("aside");
  scan.className = "scan";
  const code = document.createElement("img");
  code.src = "assets/qr.svg";
  code.alt = "QR code for the demo";
  const title = document.createElement("h2");
  title.textContent = "Try the demo app on your phone";
  const hint = document.createElement("p");
  hint.textContent = "Point your phone's camera here.";
  scan.append(code, title, hint);
  // the phone is drawn 832 tall, and keeps 8 above and below
  const fit = () => document.documentElement.style.setProperty("--fit", Math.min(1, (window.innerHeight - 16) / 832));
  window.addEventListener("resize", fit);
  fit();
  document.documentElement.classList.add("has-phone");
  document.body.replaceChildren(device, scan);
} else {
  document.documentElement.classList.toggle("in-phone", inPhone);
  // Chrome on Android can offer its Install box as soon as the page is
  // up, before main.js is: kept here for the demo's sheet, which asks in
  // place of Chrome's own banner (js/demo/install.js). Phones only.
  if (DEMO && /Android.*Mobile/.test(navigator.userAgent)) {
    window.addEventListener("beforeinstallprompt", (event) => {
      event.preventDefault();
      window.installBox = event;
    });
  }
  await import("./main.js");
}

// The tour and the dialogs dim the app only as far as its own edge: the
// strip above it goes the same shade, so the whole screen dims as one.
function dimWith(app, status) {
  const match = () => {
    // a dialog opened during the tour dims it again, over the tour's shade
    const shades = [...app.querySelectorAll("dialog[open]")].map((d) => getComputedStyle(d, "::backdrop").backgroundColor);
    if (app.querySelector(".tour-ring")) shades.push("rgb(20 40 30 / 0.62)");
    status.style.backgroundImage = shades.map((s) => `linear-gradient(${s}, ${s})`).join(", ");
  };
  new MutationObserver(match).observe(app, { subtree: true, childList: true, attributeFilter: ["open"] });
  match();
}
