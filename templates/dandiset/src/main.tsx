import { createRoot } from "react-dom/client";
import { FigletsProvider } from "@figlets/lib1/core";
import "@figlets/lib1/layout"; // the figlets theme
import App from "./App";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <FigletsProvider>
    <App />
  </FigletsProvider>,
);
