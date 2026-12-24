// Small helpers for the server-made pages: a busy state on every form, and a dialog before risky changes.
(() => {
  const dialog = document.getElementById("confirm");
  let pending = null;

  document.addEventListener("submit", (event) => {
    const form = event.target;
    const button = event.submitter;
    if (button && button.dataset.confirmTitle && pending !== form) {
      event.preventDefault();
      pending = form;
      dialog.querySelector("#confirm-title").textContent = button.dataset.confirmTitle;
      dialog.querySelector("#confirm-text").textContent = button.dataset.confirmText || "";
      dialog.querySelector("#confirm-ok").textContent = button.dataset.confirmOk || "Continue";
      dialog.opener = button;
      dialog.showModal();
      return;
    }
    pending = null;
    if (button) {
      button.setAttribute("aria-busy", "true");
      button.textContent = button.dataset.busy || "Saving…";
      setTimeout(() => (button.disabled = true));
    }
  });

  dialog?.addEventListener("click", (event) => {
    const value = event.target.value;
    if (value === "cancel") {
      pending = null;
      dialog.close();
    }
    if (value === "ok" && pending) {
      dialog.close();
      const opener = dialog.opener;
      pending.requestSubmit(opener);
    }
  });
  dialog?.addEventListener("close", () => {
    if (dialog.opener && document.contains(dialog.opener)) dialog.opener.focus();
  });
})();
