export type TagCasing = "title" | "sentence";

const CODE_WORD = /^[A-Z0-9]{1,3}(?:-[A-Z0-9]+)*$/;

function titleWord(word: string): string {
  if (!word || CODE_WORD.test(word)) return word;
  return word.charAt(0).toLocaleUpperCase() + word.slice(1).toLocaleLowerCase();
}

export function suggestTagCasing(raw: string, mode: TagCasing): string | null {
  const name = raw.trim();
  if (!name) return null;
  const words = name.split(/\s+/);
  const suggested =
    mode === "title"
      ? words.map(titleWord).join(" ")
      : words
          .map((w, i) => {
            if (!w || CODE_WORD.test(w)) return w;
            return i === 0 ? w.charAt(0).toLocaleUpperCase() + w.slice(1).toLocaleLowerCase() : w.toLocaleLowerCase();
          })
          .join(" ");
  return suggested !== name ? suggested : null;
}
