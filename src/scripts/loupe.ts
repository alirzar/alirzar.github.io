// The magnifying lens over each paper's figure (attached by PaperSlides.astro). It
// follows a mouse or pen and shows the spot under it from the figure's own file,
// which holds more pixels than the page shows, so the labels come out sharp. Touch
// screens have no hover, and phones show figures at full width anyway.

/** How much larger the lens shows the figure than the page does, at most. */
export const ZOOM = 2.5;

/** Below this, the lens would add little: the page already shows nearly every pixel. */
export const MIN_ZOOM = 1.5;

export interface LensInput {
  /** The pointer over the image, in CSS px from its top-left corner. */
  x: number;
  y: number;
  /** The image's size on the page, in CSS px. */
  shownWidth: number;
  shownHeight: number;
  /** The width of the image file, in pixels. */
  naturalWidth: number;
  /** The radius of the lens's inside, in CSS px. */
  radius: number;
  zoom?: number;
}

/**
 * How large the lens draws the image and where, so the spot under the pointer sits at
 * its centre. The magnification never goes past the file's own pixels.
 */
export function lensView({ x, y, shownWidth, shownHeight, naturalWidth, radius, zoom = ZOOM }: LensInput) {
  const z = Math.min(zoom, naturalWidth / shownWidth);
  return {
    zoom: z,
    size: [shownWidth * z, shownHeight * z],
    position: [radius - x * z, radius - y * z],
  };
}

/** Give one figure image its lens: a circle inside the figure's plate. */
export function attachLoupe(img: HTMLImageElement): void {
  const plate = img.closest<HTMLElement>('.plate');
  if (!plate) return;
  const lens = document.createElement('div');
  lens.className = 'loupe';
  lens.setAttribute('aria-hidden', 'true');
  plate.append(lens);

  let pointer: { x: number; y: number } | null = null;
  let frame = 0;
  const hide = () => {
    pointer = null;
    lens.classList.remove('is-on');
    plate.classList.remove('is-magnifying');
  };
  const draw = () => {
    frame = 0;
    if (!pointer) return;
    const box = img.getBoundingClientRect();
    const x = pointer.x - box.left;
    const y = pointer.y - box.top;
    const view = lensView({
      x,
      y,
      shownWidth: box.width,
      shownHeight: box.height,
      naturalWidth: img.naturalWidth,
      radius: lens.clientWidth / 2,
    });
    if (x < 0 || y < 0 || x > box.width || y > box.height || view.zoom < MIN_ZOOM) return hide();
    const at = plate.getBoundingClientRect();
    const outer = lens.offsetWidth / 2;
    lens.style.backgroundImage = `url("${img.currentSrc || img.src}")`;
    lens.style.backgroundSize = `${view.size[0]}px ${view.size[1]}px`;
    lens.style.backgroundPosition = `${view.position[0]}px ${view.position[1]}px`;
    lens.style.transform = `translate(${pointer.x - at.left - plate.clientLeft - outer}px, ${pointer.y - at.top - plate.clientTop - outer}px)`;
    lens.classList.add('is-on');
    plate.classList.add('is-magnifying');
  };

  img.addEventListener('pointermove', (e) => {
    // A finger, or a button held down (dragging, selecting), gets no lens.
    if (e.pointerType === 'touch' || e.buttons) return hide();
    pointer = { x: e.clientX, y: e.clientY };
    if (!frame) frame = requestAnimationFrame(draw);
  });
  img.addEventListener('pointerleave', hide);
  window.addEventListener('scroll', hide, { passive: true });
}
