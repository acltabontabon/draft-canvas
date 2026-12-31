/**
 * The film, when the site was built with one (scripts/film.mjs): a framed stage after the plates.
 *
 * Nothing of it is fetched until it is wanted, and it starts only when the visitor asks: the play
 * mark, a part of it, or a link to it from anywhere on the page. A browser lets a video start with
 * sound only after a press, and every way to start it here is one, so it starts with sound; if that
 * is refused all the same, it starts silent with captions and a plain "Sound on" button. It pauses
 * when scrolled away and resumes on return, unless the visitor paused it themselves. The dashes are
 * its parts (the editor's own presentation bar, borrowed): they fill as it plays and a press jumps
 * there. When it ends, the stage points on to the ways in.
 */
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export function setUpFilm() {
  const room = document.getElementById('film');
  const stage = room?.querySelector('[data-film]');
  if (!stage) return;
  const film = stage.querySelector('.film-video');
  const toggle = stage.querySelector('.film-toggle');
  const sound = stage.querySelector('.film-sound');
  const soundLabel = stage.querySelector('[data-film-sound-label]');
  const full = stage.querySelector('.film-full');
  const now = stage.querySelector('[data-film-now]');
  const end = stage.querySelector('.film-end');
  const length = Number(stage.dataset.filmSeconds) || 0;
  const steps = [...stage.querySelectorAll('[data-film-step]')].map((button) => ({
    button, fill: button.firstElementChild, at: Number(button.dataset.filmStep),
  }));
  let held = true; // not asked for yet, or paused by the visitor: scrolling back does not start it
  let inView = true;

  const captions = () => { for (const track of film.textTracks) track.mode = film.muted ? 'showing' : 'hidden'; };
  const reflectSound = () => {
    sound.setAttribute('aria-pressed', String(!film.muted));
    soundLabel.textContent = film.muted ? 'Sound on' : 'Sound';
    sound.setAttribute('aria-label', film.muted ? 'Turn the sound on' : 'Turn the sound off');
    if (film.muted) stage.dataset.muted = ''; else delete stage.dataset.muted;
    captions();
  };
  const setState = (state) => {
    stage.dataset.state = state;
    toggle.setAttribute('aria-label', state === 'playing' ? 'Pause the film' : 'Play the film');
  };

  /**
   * Gives the video its address, the first time the film is wanted. Until then the page holds it in
   * `data-src`: `preload="none"` is a hint, and WebKit on Linux fetched the file on load all the
   * same. True when this call is the one that set it going.
   */
  const arm = () => {
    const source = film.querySelector('source[data-src]');
    if (!source) return false;
    source.src = source.dataset.src;
    source.removeAttribute('data-src');
    film.load();
    return true;
  };

  /** With sound if the browser allows it; silently, with captions, if it does not. */
  const play = async () => {
    held = false;
    end.hidden = true;
    arm();
    try { await film.play(); } catch (error) {
      if (error.name !== 'NotAllowedError' || film.muted || held) return;
      film.muted = true;
      try { await film.play(); } catch { /* not allowed to play at all: the play mark stays */ }
    }
    reflectSound();
  };
  const seek = (at) => {
    const go = () => { film.currentTime = at; };
    if (film.readyState >= 1) go();
    else { film.addEventListener('loadedmetadata', go, { once: true }); if (!arm()) film.load(); }
  };

  film.addEventListener('play', () => setState('playing'));
  film.addEventListener('pause', () => { if (!film.ended) setState('paused'); });
  film.addEventListener('ended', () => {
    const hadFocus = stage.contains(document.activeElement);
    held = true;
    setState('ended');
    end.hidden = false;
    if (document.fullscreenElement === stage) void document.exitFullscreen();
    if (hadFocus) end.querySelector('.film-replay').focus({ preventScroll: true });
  });

  toggle.addEventListener('click', () => {
    if (film.paused) void play();
    else { held = true; film.pause(); }
  });
  sound.addEventListener('click', () => { film.muted = !film.muted; reflectSound(); });
  end.querySelector('.film-replay').addEventListener('click', () => {
    seek(0);
    // The play mark comes back with the stage; focus goes to it once it is there to take it.
    void play().then(() => toggle.focus({ preventScroll: true }));
  });
  for (const step of steps) step.button.addEventListener('click', () => { seek(step.at); void play(); });
  // A link to the film from anywhere on the page goes to it and starts it at the second it names.
  for (const link of document.querySelectorAll('[data-film-jump]')) {
    link.addEventListener('click', () => { seek(Number(link.dataset.filmJump)); void play(); });
  }

  if (stage.requestFullscreen) {
    full.hidden = false;
    full.addEventListener('click', () => void (document.fullscreenElement ? document.exitFullscreen() : stage.requestFullscreen()));
  }

  const paint = () => {
    const t = film.currentTime;
    const total = film.duration || length;
    let current = 0;
    steps.forEach((step, index) => {
      const next = steps[index + 1]?.at ?? total;
      step.fill.style.setProperty('--film-fill', Math.min(1, Math.max(0, (t - step.at) / (next - step.at))).toFixed(3));
      if (t >= step.at) current = index;
    });
    steps.forEach((step, index) => { if (index === current) step.button.setAttribute('aria-current', 'step'); else step.button.removeAttribute('aria-current'); });
    now.textContent = `${clock(t)} / ${clock(total)}`;
  };
  film.addEventListener('timeupdate', paint);
  film.addEventListener('seeked', paint);
  reflectSound();
  film.controls = false;

  if (!('IntersectionObserver' in window)) return;
  new IntersectionObserver((looks) => {
    // A busy page hands over several looks at once, oldest first, and only the last is still true:
    // read the first, and a film just scrolled to was paused with nothing left to resume it.
    inView = looks.at(-1).intersectionRatio >= 0.5;
    if (inView) { if (!held && film.paused && !film.ended) void play(); }
    else if (document.fullscreenElement !== stage) film.pause();
  }, { threshold: [0, 0.5, 1] }).observe(stage);
}
