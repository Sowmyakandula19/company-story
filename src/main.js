import { analyse } from './data.js';
import { parseSource, InputError, LIMITS } from './validate.js';
import { render } from './ui.js';

const $ = (id) => document.getElementById(id);

function showState(kind, title, detail) {
  $('story').hidden = true;
  $('status').hidden = false;
  $('status').className = `state ${kind}`;
  $('status-title').textContent = title;
  $('status-detail').textContent = detail;
}

async function start() {
  try {
    const res = await fetch('data/filings.json');
    if (!res.ok) throw new Error(`Could not load data/filings.json (HTTP ${res.status}).`);
    const blob = await res.blob();
    if (blob.size > LIMITS.bytes) throw new InputError('The data file is larger than the 2 MB limit.');
    const model = analyse(parseSource(await blob.text()));
    $('story').hidden = false; // visible first, so charts can measure width
    $('status').hidden = true;
    render(model);
    // Content is drawn after load, so honour a #link ourselves.
    $(location.hash.slice(1))?.scrollIntoView();
  } catch (error) {
    if (!(error instanceof InputError)) console.error(error);
    if (error.kind === 'empty') showState('empty', 'No filings to show yet', `${error.message} Add filings to data/filings.json and reload.`);
    else if (error.kind === 'invalid') showState('invalid', 'This data cannot be read', `${error.message} Fix the file and reload.`);
    else showState('failed', 'The report could not be built', `${error.message} Reload to try again.`);
  }
}
start();
