import { DEMO } from "./config.js";

// The page's first script. On a computer the demo opens in a phone-sized
// frame: the app is made for a phone, and in there it runs as on one.
// Everywhere else, and in a household's own app, it goes straight in.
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
  document.documentElement.classList.add("has-phone");
  document.body.replaceChildren(phone);
} else {
  document.documentElement.classList.toggle("in-phone", inPhone);
  await import("./main.js");
}
