/**
 * Word (.docx) import for the document editor.
 * The library is loaded on demand so it doesn't weigh on the first page load.
 */
import { sanitizeHtml } from '../components/RichText';

/** .docx -> safe editor HTML (headings, lists, tables, bold / italic / underline, links). */
export const importDocx = async (file: File): Promise<string> => {
  // @ts-ignore: the browser bundle has no type declarations
  const mod: any = await import('mammoth/mammoth.browser.js');
  const mammoth = mod.default || mod;
  const res = await mammoth.convertToHtml(
    { arrayBuffer: await file.arrayBuffer() },
    {
      styleMap: ["u => u", "strike => s"],
      // Pictures cannot be kept in the text (attach the file instead)
      convertImage: mammoth.images.imgElement(() => Promise.resolve({ src: '' })),
    }
  );
  return sanitizeHtml(res.value || '');
};
