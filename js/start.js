import { DEMO } from "./config.js";

// The page's first script. On a computer the demo opens in a phone-sized
// frame: the app is made for a phone, and in there it runs as on one.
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
  phone.addEventListener("load", () => phone.focus()); // for the scroll keys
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
  document.documentElement.classList.add("has-phone");
  document.body.replaceChildren(phone, scan);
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
