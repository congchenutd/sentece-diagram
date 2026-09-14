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
    "the-little-puppy-dog-jumped-and-barked-happily",
    "the-little-puppy-dog-jumped-and-barked",
    "somewhere-in-la-mancha-in-a-place-whose-name-i-d",
    "it-is-a-truth-universally-acknowledged-that-a-si",
    "the-knowledge-that-he-was-not-alone-now-was-stro",
    "the-children-sang-a-song-and-gave-presents",
    "my-parents-told-me-a-bedtime-story",
    "although-it-was-raining-the-marathon-continued-a",
  ];
  for (var i = 0; i < files.length; i++) {
    document.write('<scr' + 'ipt src="parses/' + files[i] + '.js"><\/scr' + 'ipt>');
  }
})();
