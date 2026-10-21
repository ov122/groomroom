'use strict';

/**
 * Landing page after Stripe Checkout.
 *
 * The query string is treated as a hint, not proof: the server re-reads the
 * Checkout Session from Stripe with the secret key before the booking is
 * marked paid. Passing ?session_id= by hand therefore buys nothing.
 */
(function () {
  if (window.GR && GR.mountAccount) GR.mountAccount();

  var params = new URLSearchParams(location.search);
  var bookingId = params.get('booking');
  var sessionId = params.get('session_id');

  var working = document.getElementById('state-working');
  var done = document.getElementById('state-done');

  var CHECK =
    '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.4l3.1 3L13 4.8"/></svg>';

  function show(html) {
    if (working) working.hidden = true;
    done.hidden = false;
    done.innerHTML = html;
  }

  function problem(title, message) {
    show(
      '<span class="pay-return-mark pay-return-mark--warn" aria-hidden="true">!</span>' +
        '<h1 class="callback-h1">' + title + '</h1>' +
        '<p class="callback-sub">' + message + '</p>' +
        '<div class="confirm-actions">' +
        '<a class="btn btn-primary" href="/#book">Try again</a>' +
        '<a class="btn btn-secondary" href="/portal.html">My bookings</a>' +
        '</div>'
    );
  }

  function receipt(b) {
    var balance = Math.max(0, b.price_cents - b.deposit_cents);
    var phone = b.customer && b.customer.phone ? GR.phoneDigits(b.customer.phone) : '';
    return (
      '<div class="confirm-mark" aria-hidden="true">' + CHECK + '</div>' +
      '<h1 class="callback-h1">You\'re booked.</h1>' +
      '<p class="lede"><strong>' + GR.esc(b.dog.name) + '</strong> is in the diary for ' +
      GR.longDate(b.date) + '. The deposit is paid — a confirmation text is on its way.</p>' +
      '<div class="receipt">' +
      '<div class="receipt-head"><span class="label">Booking</span><span class="ref">' + GR.esc(b.code) + '</span></div>' +
      '<div class="receipt-body">' +
      '<div class="receipt-row"><span>Groom</span><strong>' + GR.esc(b.service_name) + ' · ' + b.duration_min + ' min</strong></div>' +
      '<div class="receipt-row"><span>When</span><strong>' + GR.longDate(b.date) + ', ' + GR.prettyTime(b.start_time) + ' – ' + GR.prettyTime(b.end_time) + '</strong></div>' +
      '<div class="receipt-row"><span>Dog</span><strong>' + GR.esc(b.dog.name) + (b.dog.breed ? ' · ' + GR.esc(b.dog.breed) : '') + '</strong></div>' +
      '<div class="receipt-row"><span>Deposit paid</span><strong>' + GR.money(b.deposit_cents) + '</strong></div>' +
      '<div class="receipt-row"><span>Balance at the salon</span><strong>' + GR.money(balance) + '</strong></div>' +
      '</div></div>' +
      '<div class="confirm-actions">' +
      '<a class="btn btn-primary" href="/portal.html' + (phone ? '?phone=' + encodeURIComponent(phone) : '') + '">View my bookings</a>' +
      '<a class="btn btn-secondary" href="/">Back to the salon</a>' +
      '</div>' +
      '<div class="confirm-again">' +
      '<a class="btn btn-secondary btn-block" href="/#book" id="book-another">Book another groom</a>' +
      '</div>' +
      '<p class="confirm-foot">We\'ll text a reminder the day before. To change anything, call <a href="tel:5550100">555-0100</a> — that\'s Chis.</p>'
    );
  }

  if (!bookingId || !sessionId) {
    problem('Nothing to confirm', 'This page is the return leg from Stripe. Start a booking from the salon page.');
    return;
  }

  GR.api('/api/bookings/' + encodeURIComponent(bookingId) + '/confirm-checkout', {
    method: 'POST',
    body: JSON.stringify({ session_id: sessionId }),
  })
    .then(function (res) {
      show(receipt(res.booking));
      try {
        history.replaceState({}, '', '/pay-return.html?booking=' + encodeURIComponent(bookingId) + '&done=1');
      } catch (e) {
        /* older browsers — harmless */
      }
    })
    .catch(function (err) {
      if (err.status === 402) {
        problem('Payment not finished', 'Stripe hasn\'t confirmed this payment yet. If you were charged, wait a moment and open My bookings — it will show as paid.');
      } else if (err.status === 409) {
        problem('That slot has gone', err.message + ' Nothing was charged for this booking.');
      } else {
        problem('We couldn\'t confirm the payment', GR.esc(err.message));
      }
    });
})();
