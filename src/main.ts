import "./style.css";
import { supabase } from "./supabase";
import { route, navigate, start, clearRoutes } from "./router";
import { renderCrate } from "./screens/crate";
import { renderRecord } from "./screens/record";
import { renderOnDeck } from "./screens/ondeck";
import { renderJournal } from "./screens/journal";
import { renderAddReco } from "./screens/addreco";
import { renderSources } from "./screens/sources";
import type { Session } from "@supabase/supabase-js";

const app = document.querySelector<HTMLDivElement>("#app")!;

function renderLogin() {
  app.innerHTML = `
    <div class="login-screen">
      <h1>Discoveries</h1>
      <p>Sign in with your email to get started.</p>
      <form id="login-form">
        <input type="email" id="email" placeholder="you@example.com" required />
        <button type="submit">Send magic link</button>
      </form>
      <p id="login-msg" class="msg"></p>
    </div>
  `;

  app.querySelector<HTMLFormElement>("#login-form")!.addEventListener(
    "submit",
    async (e) => {
      e.preventDefault();
      const email = app.querySelector<HTMLInputElement>("#email")!.value;
      const msg = app.querySelector<HTMLParagraphElement>("#login-msg")!;
      msg.textContent = "Sending…";

      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: {
          emailRedirectTo: window.location.origin + window.location.pathname,
        },
      });

      msg.textContent = error
        ? error.message
        : "Check your inbox — click the link to sign in.";
    },
  );
}

function renderApp(_session: Session) {
  app.innerHTML = `
    <div id="screen"></div>
    <nav class="bottom-nav">
      <button class="nav-btn" data-route="/crate">
        <span class="nav-icon">📦</span>
        <span class="nav-label">Crate</span>
      </button>
      <button class="nav-btn" data-route="/on-deck">
        <span class="nav-icon">🎧</span>
        <span class="nav-label">On deck</span>
      </button>
      <button class="nav-btn" data-route="/journal">
        <span class="nav-icon">📓</span>
        <span class="nav-label">Journal</span>
      </button>
      <button class="nav-btn" data-route="/add-reco">
        <span class="nav-icon">➕</span>
        <span class="nav-label">Add</span>
      </button>
    </nav>
  `;

  const screen = document.querySelector<HTMLDivElement>("#screen")!;
  clearRoutes();

  // Nav highlighting
  function updateNav() {
    const hash = window.location.hash.slice(1) || "/crate";
    document.querySelectorAll<HTMLButtonElement>(".nav-btn").forEach((btn) => {
      const r = btn.dataset.route!;
      btn.classList.toggle("active", hash.startsWith(r));
    });
  }

  document.querySelectorAll<HTMLButtonElement>(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => navigate(btn.dataset.route!));
  });

  window.addEventListener("hashchange", updateNav);

  // Routes
  route("/crate", () => renderCrate(screen));
  route("/record/:id", ({ id }) => renderRecord(screen, id));
  route("/on-deck", () => renderOnDeck(screen));
  route("/journal", () => renderJournal(screen));
  route("/add-reco", () => renderAddReco(screen));
  route("/sources", () => renderSources(screen));

  start();
  updateNav();
}

async function init() {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (session) {
    renderApp(session);
  } else {
    renderLogin();
  }

  supabase.auth.onAuthStateChange((_event, session) => {
    if (session) {
      renderApp(session);
    } else {
      renderLogin();
    }
  });
}

init().catch((err) => {
  app.innerHTML = `<p class="error">Init error: ${err.message}</p>`;
});
