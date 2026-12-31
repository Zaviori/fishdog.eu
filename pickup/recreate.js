// Recreate a match: paste the bot's match message, swap players, copy the commands.
// Everything happens in the browser, nothing is sent anywhere.
(function () {
  function clean(s) {
    return s.replace(/[\u200b\u200c\u200d\ufeff]/g, "").replace(/\u00a0/g, " ").trim();
  }

  // "@foo", "foo", "<@123>" and "123..." to what the bot understands
  function player(s) {
    s = clean(s).replace(/^@/, "");
    var id = s.match(/^<@!?(\d+)>$/) || s.match(/^(\d{17,20})$/);
    return id ? "<@" + id[1] + ">" : s;
  }

  // names go in quotes, the bot can't read one with spaces otherwise; mentions stay as they are
  function quote(p) { return /^<@\d+>$/.test(p) ? p : '"' + p.replace(/"/g, "") + '"'; }

  function parse(text) {
    var out = { queue: "", id: "", teams: [], names: [] }, skip = false, done = false, header = false;
    // Discord has U+2329 and U+232A around the ranks, some programs turn them into look-alikes
    text = text.replace(/[\u2329\u27e8]/g, "\u3008").replace(/[\u232a\u27e9]/g, "\u3009");
    text.split(/\r?\n/).forEach(function (raw) {
      var line = clean(raw), m;
      if (!line) return;
      if ((m = line.match(/match id:\s*(\d+)/i))) out.id = m[1];
      if ((m = line.match(/^[*_]*(\S+?)[*_]* (?:has started|is now on)/i))) { out.queue = m[1].toLowerCase(); return; }
      if ((m = line.match(/^(\S+)\((\d+)\) results/i))) { out.queue = m[1].toLowerCase(); out.id = m[2]; return; }
      if (/^waiting on:/i.test(line)) { skip = true; return; }
      if (/^(captains?|maps?|server|player streams|unpicked):?$/i.test(line) || line === "—") done = done || out.teams.length > 0;
      if (done) return;
      // results message: "0. Team-One 931 ⟼ 940" and "> foo 900 ⟼ 910"
      if ((m = line.match(/^\d+\. (.+?) -?\d+ ⟼ -?\d+$/))) { out.names.push(m[1]); out.teams.push([]); return; }
      if ((m = line.match(/^> ?(.+?) -?\d+ ⟼ -?\d+$/)) && out.teams.length) { out.teams[out.teams.length - 1].push(player(m[1])); return; }
      line = line.replace(/<@!?(\d+)>/g, "@$1");
      if (line.indexOf("@") < 0) {
        if ((m = line.match(/([^\s:*]+)[*\s]*`?〈-?\d+〉`?$/))) { out.names.push(m[1]); header = true; }
        skip = false;
        return;
      }
      if (skip) { skip = false; return; }
      var team = line.split("@").slice(1).map(function (s) {
        // the rank of the next player is left at the end
        return player(s.replace(/`/g, "").replace(/\s*(?:〈[^〉]*〉?|<a?:\w+:\d+>|:\w+:)\s*$/, ""));
      }).filter(Boolean);
      // a long team can be split on several lines, the next team starts after its name
      if (out.names.length && !header && out.teams.length) out.teams[out.teams.length - 1].push.apply(out.teams[out.teams.length - 1], team);
      else if (team.length) out.teams.push(team);
      header = false;
    });
    out.teams = out.teams.filter(function (t) { return t.length; });
    return out;
  }

  // o: queue, id, teams (final players), names, original: running|reported|gone, result: 0|1|draw
  function commands(o) {
    var steps = [], id = o.id || "NUMBER";
    if (o.original === "running") steps.push(["Cancel the original match", "!cancel_match " + id]);
    if (o.original === "reported") steps.push(["Undo the original match", "!undo_match " + id]);
    var w = o.result === "1" ? 1 : 0;
    steps.push(["Add the match with the right players", "!match_create " + o.queue + (o.result === "draw" ? " draw" : "") +
      " winners: " + o.teams[w].map(quote).join(" ") + " losers: " + o.teams[1 - w].map(quote).join(" ")]);
    return steps;
  }

  function problems(o) {
    var errors = [], notes = [], seen = {}, all = o.teams[0].concat(o.teams[1]);
    if (!o.queue) errors.push("Fill in the queue.");
    if (!o.result) errors.push("Choose the result.");
    if (!o.teams[0].length || !o.teams[1].length) errors.push("Both teams need at least one player.");
    all.forEach(function (p) {
      var k = p.toLowerCase();
      if (seen[k]) errors.push(p + " is listed twice.");
      seen[k] = true;
    });
    if (o.teams[0].length !== o.teams[1].length) notes.push("The teams are uneven: " + o.teams[0].length + " against " + o.teams[1].length + ".");
    if (o.original !== "gone" && !o.id) notes.push("Replace NUMBER with the match number, see \"Undo a match\" for how to find it.");
    return { errors: errors, notes: notes };
  }

  if (typeof module !== "undefined") { module.exports = { parse: parse, commands: commands, problems: problems, player: player }; return; }

  var root = document.getElementById("recreate"), $ = function (n) { return root.querySelector("[data-id=" + n + "]"); };
  function el(tag, text, props) {
    var e = document.createElement(tag);
    if (text) e.textContent = text;
    Object.keys(props || {}).forEach(function (k) { e[k] = props[k]; });
    return e;
  }
  var match = null;

  function load() {
    match = parse($("paste").value);
    var ok = match.teams.length === 2;
    $("status").textContent = !$("paste").value.trim() ? "" : ok ? "" :
      "Couldn't find two teams. Copy the whole message where the bot lists both teams.";
    $("form").hidden = !ok;
    if (!ok) return;
    $("queue").value = match.queue;
    $("number").value = match.id;
    $("teams").replaceChildren.apply($("teams"), match.teams.map(function (team, t) {
      var name = match.names[t] || "Team " + (t + 1), box = el("fieldset");
      root.querySelector("[data-id=result] option[value='" + t + "']").textContent = name + " won";
      box.append(el("legend", name));
      team.forEach(function (p) {
        var row = el("div", "", { className: "player" }), label = el("label"), check = el("input", "", { type: "checkbox" });
        var sub = el("input", "", { type: "text", placeholder: "Who played instead?", hidden: true });
        sub.setAttribute("aria-label", "Who played instead of " + p + "?");
        row.dataset.name = p;
        label.append(check, el("span", p), el("small", "didn't play"));
        check.addEventListener("change", function () {
          sub.hidden = !check.checked;
          row.classList.toggle("out", check.checked);
          if (check.checked) sub.focus();
        });
        row.append(label, sub);
        box.append(row);
      });
      return box;
    }));
    update();
  }

  function update() {
    if (!match || match.teams.length !== 2) return;
    var o = {
      queue: clean($("queue").value), id: clean($("number").value).replace(/\D/g, ""),
      original: $("original").value, result: $("result").value,
      teams: Array.from(root.querySelectorAll("fieldset")).map(function (box) {
        return Array.from(box.querySelectorAll(".player")).map(function (row) {
          return row.querySelector("[type=checkbox]").checked ? player(row.querySelector("[type=text]").value) : row.dataset.name;
        }).filter(Boolean);
      })
    };
    var p = problems(o);
    $("notes").replaceChildren.apply($("notes"), p.errors.concat(p.notes).map(function (n) { return el("li", n); }));
    $("out").replaceChildren.apply($("out"), p.errors.length ? [] : commands(o).map(function (s) {
      var li = el("li", s[0]), line = el("div", "", { className: "cmd" }), copy = el("button", "Copy", { type: "button" });
      copy.addEventListener("click", function () {
        navigator.clipboard.writeText(s[1]).then(function () { copy.textContent = "Copied"; }, function () { copy.textContent = "Copy failed"; });
        setTimeout(function () { copy.textContent = "Copy"; }, 2000);
      });
      line.append(el("code", s[1]), copy);
      li.append(line);
      return li;
    }));
  }

  $("paste").addEventListener("input", load);
  $("form").addEventListener("input", update);
  $("form").addEventListener("change", update);
  $("form").addEventListener("submit", function (e) { e.preventDefault(); });
  load();
})();
