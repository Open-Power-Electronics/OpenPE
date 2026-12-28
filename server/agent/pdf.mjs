import express from 'express';
import { renderDatasheetPage } from '../datasheets.mjs';
import {
  attachmentPage,
  maxAgentPdfBytes,
  maxAgentPdfPages,
} from '../generated/agent-file-format.mjs';

export function registerAgentPdf(app) {
  const lifetime = new AbortController();
  const parse = express.raw({ type: 'application/pdf', limit: maxAgentPdfBytes, inflate: false });
  let active = 0;
  app.post('/api/chat/pdf-text', (req, res) => {
    if (lifetime.signal.aborted) return res.sendStatus(503);
    if (!req.is('application/pdf') || Object.keys(req.query).length)
      return res.status(400).json({ error: 'Select a PDF file.' });
    if (active >= 2) return res.status(429).json({ error: 'The PDF reader is busy. Try again.' });
    active++;
    const control = new AbortController();
    res.once('close', () => control.abort());
    parse(req, res, async (error) => {
      try {
        if (error || !Buffer.isBuffer(req.body) || req.body.subarray(0, 5).toString() !== '%PDF-')
          return res
            .status(error?.status === 413 ? 413 : 400)
            .json({ error: 'Choose a PDF up to 12 MiB.' });
        const signal = AbortSignal.any([
          control.signal,
          lifetime.signal,
          AbortSignal.timeout(20000),
        ]);
        const result = await renderDatasheetPage(req.body, 1, false, undefined, signal, {
          operation: 'attachment',
        });
        if (result.rejected) {
          const reasons = {
            pages: `Choose a PDF with up to ${maxAgentPdfPages} pages.`,
            size: 'PDF text exceeds 128 KiB. Attach a shorter excerpt.',
            empty: 'No selectable text found. Attach an image of the relevant page.',
          };
          return res.status(422).json({ error: reasons[result.rejected] });
        }
        const pages = result.pages.map((text, index) => attachmentPage(text, index + 1));
        res.set('Cache-Control', 'no-store').json({ text: pages.join('\n\n') });
      } catch {
        if (!res.destroyed)
          res
            .status(422)
            .json({
              error: 'Could not extract PDF text. Try an unlocked PDF or attach page images.',
            });
      } finally {
        active--;
      }
    });
  });
  return () => lifetime.abort();
}
