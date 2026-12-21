import { useState } from 'react';
import { WRITER } from './write';
import { installWriter, progressText, tryAgain, uninstallWriter, useWriter } from './writer';

/** Settings: install the on-device AI at any time, see how far it is, and remove it again. */
export function AISettings() {
  const { status, share, leftS, starting, stored } = useWriter();
  const [removing, setRemoving] = useState(false);
  const [msg, setMsg] = useState('');
  const remove = async () => {
    if (!window.confirm(`Remove the AI? This frees about ${WRITER.downloadMB} MB. Your plans and results stay, and you can install it again.`)) return;
    setRemoving(true);
    try { await uninstallWriter(); setMsg('The AI is removed.'); } catch { setMsg('The browser could not remove it. Try again.'); }
    setRemoving(false);
  };
  return (
    <div className="setting" data-testid="ai-settings">
      <h3>AI advice</h3>
      <div className="ctl">
        {status === 'absent' || status === 'failed' ? <button className="btn small primary" onClick={() => { setMsg(''); void installWriter(); }} data-testid="ai-install">{status === 'failed' ? 'Try again' : 'Install'}</button> : null}
        {status === 'crashed' ? <button className="btn small" onClick={() => void tryAgain()} data-testid="ai-settings-again">Try it again</button> : null}
        {status === 'ready' || (stored && (status === 'small' || status === 'crashed')) ? <button className="btn small danger" onClick={() => void remove()} disabled={removing} data-testid="ai-remove">{removing ? 'Removing…' : 'Remove'}</button> : null}
      </div>
      <p>A small AI that writes advice from each result. It runs on this device and your plans are not sent anywhere.</p>
      <p role="status" data-testid="ai-status">
        {status === 'ready' ? `Installed. It takes about ${WRITER.downloadMB} MB.`
          : status === 'installing' ? `Installing: ${progressText({ share, leftS, starting })}`
            : status === 'small' ? `${msg ? `${msg} ` : ''}This phone cannot run it: it needs about 1 GB of memory, more than the phone gives a web page.${stored ? ` The download still takes up to ${WRITER.downloadMB} MB here, and you can remove it.` : ' Open the app on a computer for AI advice.'}`
            : status === 'crashed' ? 'Switched off: the page closed while it was running, probably because it ran out of memory.'
            : status === 'unsupported' ? 'This browser cannot run it: it needs WebGPU. Try a recent Chrome or Edge on a computer.'
              : status === 'failed' ? 'The download stopped. Check the connection and try again; it goes on from where it was.'
                : status === 'absent' ? `${msg ? `${msg} ` : ''}Not installed. The download is about ${WRITER.downloadMB} MB, from Hugging Face and GitHub.` : 'Checking…'}
      </p>
      {status === 'installing' ? <progress max={1} value={starting ? undefined : share} aria-label="Installed" /> : null}
    </div>
  );
}
