import React from "react";
import ReactDOM from "react-dom/client";
import "./app/globals.css";
import { WalletProvider } from "./context/WalletContext";
import HomePage from "./app/page";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <WalletProvider>
      <HomePage />
    </WalletProvider>
  </React.StrictMode>,
);
