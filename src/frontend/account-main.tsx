import { createRoot } from "react-dom/client";
import { WalletPage } from "./WalletPage";
import "../shared/style.css";
import { PlatformGate } from "../shared/PlatformAuth";

createRoot(document.getElementById("root")!).render(
  <PlatformGate>
    <WalletPage />
  </PlatformGate>,
);
