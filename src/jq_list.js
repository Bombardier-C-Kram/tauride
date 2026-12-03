// generic jQuery list with accessible selectable items
(function ($) {
  const L = 'list'; const S = 'list_sel'; const F = 'list_focus'; // css classes
  const ES = 'list-selection-changed'; const EO = 'list-order-changed'; // event names
  function pg($l) { const $c = $('>', $l); return ~~($l.height() / ($c.eq(1).position().top - $c.position().top)); } // page size
  function idx($l) { return $(`>.${F}`, $l).index(); } // index of focused item
  const methods = {
    init() {
      return (this.addClass(L)
        .on('click', '>:not(.ui-sortable-helper)', function (e) {
          if (e.altKey || e.metaKey) return;
          const $a = $(this); const $l = $a.parent();
          e.ctrlKey && !e.shiftKey ? $a.toggleClass(S) : $l.list('select', $a.index(), e.ctrlKey, e.shiftKey);
          $l.trigger(ES); return !1;
        })
        .on('focus', '*', function () {
          $(this).parentsUntil(`.${L}`).addBack().eq(0)
            . addClass(F);
        })
        .on('blur', '*', function () {
          $(this).parentsUntil(`.${L}`).addBack().eq(0)
            .removeClass(F);
        })
        .keydown(function (e) {
          const $l = $(this);
          const ck = e.ctrlKey;
          const sk = e.shiftKey;
          const ak = e.altKey;
          if (e.metaKey) return;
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
            }
          } else if (!ck && !sk) {
            switch (e.which) {
              /* A-up */case 38: case 63232: $l.list('move', -1); return !1;
              /* A-dn */case 40: case 63233: $l.list('move', 1); return !1;
            }
          }
        })
      );
    },
    select(i, ctrl, shift) {
      return this.each(function () {
        const $l = $(this); const $a = $l.children(); const n = $a.length;
        i = i < 0
          ? 0
          : i >= n
            ? n - 1
            // todo: this is modifying "i" in the outer scope, may cause trouble for
            // $('#l1,#l2').list('select',...)
            : i;
        if (!ctrl) { $a.removeClass(S).eq(i).addClass(S); }
        if (shift) { const an = $l.data('list-anchor') || 0; const m = i < an ? i : an; const M = i + an - m; $a.slice(m, M + 1).addClass(S); } else { $l.data('list-anchor', i); }
        const $f = $a.eq(i); const q = 'a,:input'; ($f.is(q) ? $f : $f.find(q).eq(0)).focus(); // q:query for focusable elements
        $l.trigger(ES);
      });
    },
    move(d) {
      d = Math.sign(d) || 1;
      return this.each(function () {
        const $l = $(this); const $s = $l.find(`>.${S}`); if ($s.length !== 1) return; // todo: support multiple selection
        d < 0 ? $s.prev().before($s) : $s.next().after($s);
        const q = 'a,:input'; ($s.is(q) ? $s : $s.find(q).eq(0)).focus(); // q:query for focusable elements
        $l.trigger(EO);
      });
    },
  };
  $.fn.list = function (x) {
    if (typeof x !== 'string') return methods.init.apply(this, arguments);
    if (methods[x]) return methods[x].apply(this, [].slice.call(arguments, 1));
    console.error(`Method ${x} does not exist on jQuery.list`);
  };
}(jQuery));
