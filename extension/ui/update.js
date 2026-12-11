// Opened in a tab, because Chrome only shows its folder and Allow questions there.
import { savedFolder, useFolder, install } from '../src/update.js';

const $ = id => document.getElementById(id);
let folder = await savedFolder();
$('title').textContent = folder ? 'Update Sub' : 'Choose the Sub folder once';
$('text').textContent = folder ? 'Click Update. If Chrome asks, click Allow.'
  : 'Click the button, open Documents, choose the “Sub Chrome” folder and click Select Folder. If Chrome asks, click Allow. Next time you only click Update.';
$('go').textContent = folder ? 'Update' : 'Choose folder and update';
$('go').onclick = async () => {
  $('go').disabled = true;
  try {
    if (folder) {
      if (await folder.requestPermission({ mode: 'readwrite' }) !== 'granted') throw new Error('Chrome needs your permission to update Sub. Click Update, then Allow.');
      try { await useFolder(folder); }
      catch (e) { folder = null; $('go').textContent = 'Choose folder and update'; throw e; }
    } else folder = await useFolder(await showDirectoryPicker({ id: 'sub', mode: 'readwrite', startIn: 'documents' }));
    await install(folder, t => { $('status').textContent = t; });
    $('status').textContent = 'Updated. Sub is restarting. Click the Sub icon to open it again.';
  } catch (e) {
    $('status').textContent = e.name === 'AbortError' ? 'No folder was chosen.' : e.message;
    $('go').disabled = false;
  }
};
