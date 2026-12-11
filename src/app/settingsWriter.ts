// Writing one small settings file: one write at a time, and a burst of
// changes leaves the newest snapshot in the file rather than whichever write
// finished last. Kept apart from the settings themselves so the ordering can
// be tested with a slow file system.

import path from "path";

/** The file operations a writer needs; `fs/promises` in the app. */
export interface SettingsWriterFs {
  mkdir(dir: string, options: { recursive: true }): Promise<void>;
  writeFile(file: string, text: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
}

/** What a writer does around each saved snapshot. */
export interface SettingsWriterOptions {
  fs: SettingsWriterFs;
  /** A temporary name for `file`, unique to this write. */
  temporary: (file: string) => string;
  /** A snapshot was renamed into place, with the text that landed. */
  onSaved?: (text: string) => void;
  /** A snapshot could not be written. */
  onError?: (error: unknown) => void;
}

/** Queues snapshots by file; the newest one waits for the write in flight. */
export interface SettingsWriter {
  write(file: string, text: string): void;
  /** A write or a queued snapshot for `file` is still to land. */
  busy(file: string): boolean;
}

interface Writer {
  running: boolean;
  pending: string | null;
}

export function createSettingsWriter(options: SettingsWriterOptions): SettingsWriter {
  const writers = new Map<string, Writer>();

  const drain = async (file: string, writer: Writer): Promise<void> => {
    writer.running = true;
    try {
      while (writer.pending !== null) {
        const text = writer.pending;
        writer.pending = null;
        try {
          await options.fs.mkdir(path.dirname(file), { recursive: true });
          const temporary = options.temporary(file);
          await options.fs.writeFile(temporary, text);
          await options.fs.rename(temporary, file);
          if (writer.pending === null) options.onSaved?.(text);
        } catch (e) {
          options.onError?.(e);
          // A newer snapshot may still be saved; once none is waiting, stop.
          if (writer.pending === null) break;
        }
      }
    } finally {
      writer.running = false;
      if (writer.pending === null) writers.delete(file);
      else void drain(file, writer);
    }
  };

  return {
    write(file, text) {
      let writer = writers.get(file);
      if (!writer) {
        writer = { running: false, pending: null };
        writers.set(file, writer);
      }
      writer.pending = text;
      if (!writer.running) void drain(file, writer);
    },
    busy(file) {
      const writer = writers.get(file);
      return writer !== undefined && (writer.running || writer.pending !== null);
    },
  };
}
