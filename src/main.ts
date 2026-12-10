import "./style.css";
import { supabase } from "./supabase";
import type { Session } from "@supabase/supabase-js";

const app = document.querySelector<HTMLDivElement>("#app")!;

function renderLogin() {
  app.innerHTML = `
    <h1>Discoveries</h1>
    <p>Sign in with your email to get started.</p>
    <form id="login-form">
      <input type="email" id="email" placeholder="you@example.com" required />
      <button type="submit">Send magic link</button>
    </form>
    <p id="login-msg" class="msg"></p>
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

function renderHome(session: Session) {
  app.innerHTML = `
    <h1>Discoveries</h1>
    <p>Signed in as ${session.user.email}</p>
    <p>Your music journal is coming soon.</p>
    <button id="sign-out">Sign out</button>
  `;

  app.querySelector<HTMLButtonElement>("#sign-out")!.addEventListener(
    "click",
    async () => {
      await supabase.auth.signOut();
    },
  );
}

async function init() {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (session) {
    renderHome(session);
  } else {
    renderLogin();
  }

  supabase.auth.onAuthStateChange((_event, session) => {
    if (session) {
      renderHome(session);
    } else {
      renderLogin();
    }
  });
}

init();
