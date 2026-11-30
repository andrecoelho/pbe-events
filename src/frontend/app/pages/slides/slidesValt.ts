import { trackSaves, type SaveStateValue } from '@/frontend/components/SaveState';
import { api, type Outcome } from '@/frontend/utils/api';
import { proxy } from 'valtio';

export interface Slide {
  id: string;
  number: number;
  content: string;
}

interface SlidesStore {
  initialized: boolean;
  eventId: string;
  eventName: string;
  titleRemarks: string;
  slides: Slide[];
  saveState: SaveStateValue;
}

export class SlidesValt {
  store: SlidesStore;
  private track: ReturnType<typeof trackSaves>;

  constructor() {
    this.store = proxy<SlidesStore>({
      initialized: false,
      eventId: '',
      eventName: '',
      titleRemarks: '',
      slides: [],
      saveState: 'idle'
    });
    this.track = trackSaves(this.store);
  }

  async init(eventId: string) {
    const result = await api<{ eventName: string; titleRemarks: string; slides: Slide[] }>(
      `/api/events/${eventId}/slides`
    );

    if (!result.ok) {
      return { ok: false, error: `Couldn’t load the slides. ${result.error}` } as const;
    }

    this.store.eventId = eventId;
    this.store.eventName = result.data.eventName;
    this.store.titleRemarks = result.data.titleRemarks;
    this.store.slides = result.data.slides;
    this.store.initialized = true;

    return { ok: true } as const;
  }

  // Saves the edited title remarks cell.
  async saveTitleRemarks(text: string): Promise<Outcome> {
    const value = text.trim();
    const before = this.store.titleRemarks;

    if (value === before) {
      return { ok: true };
    }

    this.store.titleRemarks = value;

    const result = await this.track(
      api(`/api/events/${this.store.eventId}/title-remarks`, { method: 'PATCH', json: { titleRemarks: value } })
    );

    if (!result.ok) {
      this.store.titleRemarks = before;
      return { ok: false, error: result.error };
    }

    return { ok: true };
  }

  // Saves an edited slide cell.
  async saveSlide(slideId: string, text: string): Promise<Outcome> {
    const slide = this.store.slides.find((s) => s.id === slideId);
    const value = text.trim();

    if (!slide || value === slide.content) {
      return { ok: true };
    }

    const before = slide.content;

    slide.content = value;

    const result = await this.track(api(`/api/slides/${slideId}`, { method: 'PATCH', json: { content: value } }));

    if (!result.ok) {
      slide.content = before;
      return { ok: false, error: result.error };
    }

    return { ok: true };
  }

  async addSlide(): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
    const result = await this.track(
      api<{ slideId: string; number: number }>(`/api/events/${this.store.eventId}/slides`, {
        method: 'POST',
        json: { content: '' }
      })
    );

    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    this.store.slides.push({ id: result.data.slideId, number: result.data.number, content: '' });

    return { ok: true, id: result.data.slideId };
  }

  async deleteSlide(slideId: string): Promise<Outcome> {
    const slideToDelete = this.store.slides.find((s) => s.id === slideId);

    if (!slideToDelete) {
      return { ok: false, error: 'Slide not found' };
    }

    const result = await this.track(api(`/api/slides/${slideId}`, { method: 'DELETE' }));

    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    // Remove the slide and close the gap in the numbering, as the server did.
    this.store.slides = this.store.slides.filter((s) => s.id !== slideId);
    this.store.slides.forEach((slide) => {
      if (slide.number > slideToDelete.number) {
        slide.number -= 1;
      }
    });

    return { ok: true };
  }
}
