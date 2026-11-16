import { createRoot } from "react-dom/client";
import { WalletPage } from "./WalletPage";
import "./style.css";
import { PlatformGate } from "./PlatformAuth";

createRoot(document.getElementById("root")!).render(
  <PlatformGate>
    <WalletPage />
  </PlatformGate>,
);
