// Preferences > Title
(function () {
  let wt; // <input> element for Window Title
  D.prf_tabs.title = {
    name: 'Title',
    init(t) {
      wt = I.title_inp;
      const subs = I.title_subs;
      subs.onclick = function (x) { x.target.nodeName === 'A' && D.util.insert(wt, x.target.textContent); wt.focus(); };
      const a = subs.querySelectorAll('a'); for (let i = 0; i < a.length; i++) { a[i].href = '#'; a[i].title = 'Click to insert'; }
      I.title_rst.onclick = function () {
        wt.value = D.prf.title.getDefault();
        wt.focus();
        return !1;
      };
    },
    activate() { wt.focus(); },
    load() { wt.value = D.prf.title(); },
    save() { D.prf.title(wt.value); },
  };
}());
