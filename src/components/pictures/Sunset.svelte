<div class="sunset" aria-hidden="true">
  <svg viewBox="0 0 800 480" preserveAspectRatio="xMidYMax slice">
    <path class="sky" d="M0 0H800V480H0Z" />
    <circle class="sun" cx="400" cy="214" r="164" />
    <path class="far" d="M0 300C120 250 220 262 330 296S560 330 660 286 760 250 800 256V480H0Z" />
    <path class="middle" d="M0 372C130 320 260 318 400 356S660 392 800 326V480H0Z" />
  </svg>
  <span class="bag"></span>
  <svg viewBox="0 0 800 480" preserveAspectRatio="xMidYMax slice">
    <path class="near" d="M0 436C180 392 330 400 480 420S700 428 800 398V480H0Z" />
  </svg>
</div>

<style>
  .sunset { position: relative; height: 100%; overflow: clip; container-type: size; }
  svg { position: absolute; inset: 0; width: 100%; height: 100%; }
  .sky { fill: light-dark(#d2482b, #7d2f1f); }
  .sun { fill: light-dark(#f5e6c8, #d8c49c); }
  .far { fill: light-dark(#b23a2c, #6a2620); }
  .middle { fill: light-dark(#8a2338, #541726); }
  .near { fill: light-dark(#5a1324, #320b16); }
  .bag { position: absolute; bottom: 3cqh; left: 50%; width: 42cqh; aspect-ratio: 8 / 15; translate: -50%; background: url("/brand/coffee-bags-hd.webp") left 55% / 300% auto no-repeat; }
</style>
