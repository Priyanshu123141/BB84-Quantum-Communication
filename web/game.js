// "Find the key": a 4-letter word and the bits Alice sent; the player works out the key (word XOR key = sent).
"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const WORDS = ["LOCK", "CODE", "SAFE", "SPIN", "WAVE", "BEAM", "DATA", "LENS", "BITS", "KEYS", "ATOM", "CHIP", "LINK", "SEND", "NOTE", "MATH"];
  const byteOf = (ch) => ch.charCodeAt(0).toString(2).padStart(8, "0");
  const xor = (a, b) => [...a].map((c, i) => (c === b[i] ? "0" : "1")).join("");
  const randByte = () => crypto.getRandomValues(new Uint8Array(1))[0].toString(2).padStart(8, "0");
  const pick = (list) => list[crypto.getRandomValues(new Uint32Array(1))[0] % list.length];

  const g = { word: "", letters: [], key: [], sent: [], hinted: new Set(), solved: false, last: "" };
  const sheet = $("kgSheet");
  const boxes = () => [...sheet.querySelectorAll("input")];
  function msg(state, html) { const m = $("kgMsg"); m.dataset.s = state; m.innerHTML = html; }

  function newRound() {
    let word;
    do { word = pick(WORDS); } while (word === g.last);
    g.last = g.word = word;
    g.letters = [...word];
    do { g.key = g.letters.map(randByte); } while (g.key.every((k) => k === "00000000"));
    g.sent = g.letters.map((ch, i) => xor(byteOf(ch), g.key[i]));
    g.hinted = new Set(); g.solved = false; g.per = 0;
    layout(true);
    msg("", "");
  }

  // the worksheet: Word, Key and Sent stacked so each bit sits over the next; all four letters side by side,
  // or two and two when the page is narrow (a phone)
  function layout(fresh) {
    const per = sheet.clientWidth && sheet.clientWidth < 470 ? 2 : 4;
    if (!fresh && per === g.per) return;
    const keep = fresh ? [] : boxes().map((el) => [el.value, el.className, el.readOnly]);
    g.per = per;
    let html = "";
    for (let a = 0; a < g.letters.length; a += per) {
      const idx = g.letters.map((_, i) => i).slice(a, a + per);
      html += `<table class="kg-table"><thead><tr><th></th>${idx.map((i) => `<th scope="col">${g.letters[i]} <span>(${g.letters[i].charCodeAt(0)})</span></th>`).join("")}</tr></thead><tbody>` +
        `<tr><th scope="row">Word</th>${idx.map((i) => `<td class="bits">${byteOf(g.letters[i])}</td>`).join("")}</tr>` +
        `<tr class="key"><th scope="row">Key</th>${idx.map((i) =>
          `<td><input type="text" inputmode="numeric" autocomplete="off" spellcheck="false" placeholder="8 bits" data-i="${i}" aria-label="Key for ${g.letters[i]}"></td>`).join("")}</tr>` +
        `<tr><th scope="row">Sent</th>${idx.map((i) => `<td class="bits">${g.sent[i]}</td>`).join("")}</tr></tbody></table>`;
    }
    sheet.innerHTML = html;
    boxes().forEach((el, i) => { if (keep[i]) [el.value, el.className, el.readOnly] = keep[i]; });
  }
  new ResizeObserver(() => { if (g.letters.length) layout(false); }).observe(sheet);

  function mark(el, state) { el.classList.toggle("good", state === "good"); el.classList.toggle("bad", state === "bad"); el.classList.toggle("hint", state === "hint"); }

  // only 0s and 1s, 8 to a box; keep typing (or paste the whole key) and the rest goes on into the next boxes
  sheet.addEventListener("input", (e) => {
    const el = e.target.closest("input");
    if (!el || g.solved) return;
    const all = boxes(), i = Number(el.dataset.i), clean = el.value.replace(/[^01]/g, "");
    let j = i;
    if (clean.length > 8) {
      const rest = clean.slice(8);
      el.value = clean.slice(0, 8);
      for (let k = 0; j + 1 < all.length && k < rest.length; k += 8) { j++; all[j].value = rest.slice(k, k + 8); mark(all[j], ""); g.hinted.delete(j); }
    } else el.value = clean;
    mark(el, ""); g.hinted.delete(i);
    if ($("kgMsg").dataset.s === "bad") msg("", "");
    const typed = e.inputType && e.inputType.startsWith("insert");
    if (j !== i) { all[j].focus(); all[j].setSelectionRange(all[j].value.length, all[j].value.length); }
    else if (typed && el.value.length === 8 && all[i + 1] && !all[i + 1].value) all[i + 1].focus();
  });
  sheet.addEventListener("keydown", (e) => {
    const el = e.target.closest("input");
    if (!el) return;
    const all = boxes(), i = Number(el.dataset.i);
    if (e.key === "Enter") { e.preventDefault(); check(); }
    else if (e.key === "Backspace" && el.value === "" && i > 0) { e.preventDefault(); all[i - 1].focus(); }
  });

  function check() {
    if (g.solved) return;
    const all = boxes();
    const short = all.findIndex((el) => el.value.length !== 8);
    if (short >= 0) { msg("bad", `Each box needs 8 bits. The one under ${g.letters[short]} has ${all[short].value.length}.`); all[short].focus(); return; }
    let right = 0;
    all.forEach((el, i) => { const ok = el.value === g.key[i]; if (ok) right++; mark(el, ok ? "good" : "bad"); });
    if (right < all.length) {
      msg("bad", `${right} of ${all.length} right. Go through the red ones bit by bit: does the bit change between Word and Sent?`);
      return;
    }
    g.solved = true;
    all.forEach((el) => { el.readOnly = true; });
    const used = g.hinted.size ? ` (with ${g.hinted.size} hint${g.hinted.size > 1 ? "s" : ""})` : "";
    msg("ok", `That's the key${used}. Bob has the same key, so he flips the same bits of what Alice sent and reads “${g.word}”. Press New word for another.`);
  }

  function hint() {
    if (g.solved) return;
    const all = boxes(), i = all.findIndex((el, j) => el.value !== g.key[j]);
    if (i < 0) { msg("hint", "Every box is right already. Press Check."); return; }
    all[i].value = g.key[i]; mark(all[i], "hint"); g.hinted.add(i);
    const ch = g.letters[i];
    msg("hint", `For ${ch}: the word is ${byteOf(ch)} and Alice sent ${g.sent[i]}. Where a bit changed, the key has a 1; where it stayed the same, a 0. So the key for ${ch} is <b>${g.key[i]}</b>.`);
  }

  $("kgCheck").addEventListener("click", check);
  $("kgHint").addEventListener("click", hint);
  $("kgNew").addEventListener("click", newRound);
  newRound();
})();
