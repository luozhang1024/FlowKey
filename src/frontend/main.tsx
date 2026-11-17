import { createRoot } from "react-dom/client";
import { App } from "./App";
import { PlatformGate } from "../shared/PlatformAuth";
createRoot(document.getElementById("root")!).render(
  <PlatformGate desktop>
    <App />
  </PlatformGate>,
);
