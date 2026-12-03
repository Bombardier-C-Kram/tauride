// generic jQuery list with accessible selectable items
(function jqList($) {
  const L = 'list'; const S = 'list_sel'; const F = 'list_focus'; // css classes
  const ES = 'list-selection-changed'; const EO = 'list-order-changed'; // event names
  function pg($l) { // page size
    const $c = $('>', $l);
    const rows = Math.trunc($l.height() / ($c.eq(1).position().top - $c.position().top));
    return Number.isFinite(rows) ? rows : 0;
  }
  function idx($l) { return $(`>.${F}`, $l).index(); } // index of focused item
  const methods = {
    init() {
      return (this.addClass(L)
        .on('click', '>:not(.ui-sortable-helper)', function onClick(e) {
          if (e.altKey || e.metaKey) return undefined;
          const $a = $(this); const $l = $a.parent();
          e.ctrlKey && !e.shiftKey ? $a.toggleClass(S) : $l.list('select', $a.index(), e.ctrlKey, e.shiftKey);
          $l.trigger(ES); return !1;
        })
        .on('focus', '*', function onFocus() {
          $(this).parentsUntil(`.${L}`).addBack().eq(0)
            .addClass(F);
        })
        .on('blur', '*', function onBlur() {
          $(this).parentsUntil(`.${L}`).addBack().eq(0)
            .removeClass(F);
        })
        .keydown(function onKeydown(e) {
          const $l = $(this);
          const ck = e.ctrlKey;
          const sk = e.shiftKey;
          const ak = e.altKey;
          if (e.metaKey) return undefined;
          if (!ak) {
            switch (e.which) {
              /* C-a */case 65: if (ck) {
                $l.children().addClass(S).eq(0).focus();
                $l.trigger(ES);
                return !1;
              } break;
              /* up  */case 38: case 63232: $l.list('select', idx($l) - 1, ck, sk); return !1;
              /* down */case 40: case 63233: $l.list('select', idx($l) + 1, ck, sk); return !1;
              /* home */case 36: case 63273: $l.list('select', 0, ck, sk); return !1;
              /* end */case 35: case 63275: $l.list('select', $('>', $l).length - 1, ck, sk); return !1;
              /* pgup */case 33: case 63276: $l.list('select', idx($l) - pg($l), ck, sk); return !1;
              /* pgdn */case 34: case 63277: $l.list('select', idx($l) + pg($l), ck, sk); return !1;
              default: break;
            }
          } else if (!ck && !sk) {
            switch (e.which) {
              /* A-up */case 38: case 63232: $l.list('move', -1); return !1;
              /* A-dn */case 40: case 63233: $l.list('move', 1); return !1;
              default: break;
            }
          }
          return undefined;
        })
      );
    },
    select(target, ctrl, shift) {
      // Shared by every selected list: the clamped index of one list is the starting index of
      // the next, so $('#l1,#l2').list('select', ...) can clamp differently than per list.
      let i = target;
      return this.each(function selectItem() {
        const $l = $(this); const $a = $l.children(); const n = $a.length;
        if (i < 0) i = 0;
        else if (i >= n) i = n - 1;
        if (!ctrl) { $a.removeClass(S).eq(i).addClass(S); }
        if (shift) { const an = $l.data('list-anchor') || 0; const m = i < an ? i : an; const M = i + an - m; $a.slice(m, M + 1).addClass(S); } else { $l.data('list-anchor', i); }
        const $f = $a.eq(i); const q = 'a,:input'; ($f.is(q) ? $f : $f.find(q).eq(0)).focus(); // q:query for focusable elements
        $l.trigger(ES);
      });
    },
    move(direction) {
      const d = Math.sign(direction) || 1;
      return this.each(function moveItem() {
        const $l = $(this); const $s = $l.find(`>.${S}`);
        if ($s.length !== 1) return; // todo: support multiple selection
        d < 0 ? $s.prev().before($s) : $s.next().after($s);
        const q = 'a,:input'; ($s.is(q) ? $s : $s.find(q).eq(0)).focus(); // q:query for focusable elements
        $l.trigger(EO);
      });
    },
  };
  $.fn.list = function list(x, ...args) {
    if (typeof x !== 'string') return methods.init.apply(this, [x, ...args]);
    if (methods[x]) return methods[x].apply(this, args);
    // eslint-disable-next-line no-console -- misuse of the plugin has no other channel
    console.error(`Method ${x} does not exist on jQuery.list`);
    return undefined;
  };
}(window.jQuery));
