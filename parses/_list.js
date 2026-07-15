// Loads every parsed-sentence file in this folder. The reed-kellogg-parse skill
// maintains the list below — one entry per sentence (filename without ".js").
// index.html loads only this file (before app.js); document.write inserts each
// parse <script> synchronously, so they execute in order before app.js — exactly
// as static tags would — and it works from file:// with no build step.
(function () {
  var files = [
    "why-did-the-committee-reject-the-proposal",
    "because-it-rained-we-canceled-the-picnic",
    "because-the-weather-changed-suddenly-the-hikers",
    "maria-finished-the-report-and-james-presented",
    "the-quick-brown-fox-jumps-over-the-lazy-dog",
    "my-grandmother-bakes-apple-pies-for-the-neighbor",
    "maria-studies-chemistry-and-james-plays-the-guit",
    "the-book-that-she-recommended-became-an-instant",
    "the-old-lighthouse-keeper-repaired-the-broken-la",
    "why-did-the-committee-reject-the-proposal-despit",
    "the-book-that-she-recommended-became-a-bestselle",
  ];
  for (var i = 0; i < files.length; i++) {
    document.write('<scr' + 'ipt src="parses/' + files[i] + '.js"><\/scr' + 'ipt>');
  }
})();
