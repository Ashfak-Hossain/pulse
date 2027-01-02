import { Button } from '@pulse/ui/button';
import { Download } from 'lucide-react';
import { CopyButton } from './copy-button';
import { focusHeading } from './focus-heading';

type RecoveryCodeListProps = {
  email: string;
  codes: string[];
  closing: boolean;
  onClose: () => void;
};

/** The only time anyone sees these codes. Whoever loses them can get new ones with the app. */
export function RecoveryCodeList({ email, codes, closing, onClose }: RecoveryCodeListProps) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2.5">
        <h1 ref={focusHeading} tabIndex={-1} className="text-2xl outline-none lg:text-4xl">
          Save your recovery codes
        </h1>
        <p className="text-muted-foreground lg:text-lg/6.5">
          Your authenticator app is on. If you lose your phone, one of these codes signs you in.
          Each works once, and we cannot show them again.
        </p>
      </div>
      {/* A page translator would send the codes to its server */}
      <ul
        translate="no"
        className="grid grid-cols-1 gap-x-4 gap-y-2 rounded-2xl bg-muted p-4 font-mono sm:p-5 min-[360px]:grid-cols-2"
      >
        {codes.map((code) => (
          <li key={code} className="whitespace-nowrap">
            {code}
          </li>
        ))}
      </ul>
      <div className="-ml-2 flex flex-wrap gap-x-3">
        <CopyButton text={codes.join('\n')} label="Copy all" />
        <Button variant="ghost" size="inline" onClick={() => download(email, codes)}>
          <Download aria-hidden="true" />
          Download
        </Button>
      </div>
      <Button aria-disabled={closing} onClick={() => !closing && onClose()}>
        I saved them
      </Button>
    </div>
  );
}

function download(email: string, codes: string[]) {
  const text = [`Pulse recovery codes for ${email}`, 'Each code works once.', '', ...codes, ''];
  const url = URL.createObjectURL(new Blob([text.join('\n')], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'pulse-recovery-codes.txt';
  link.click();
  // Safari starts the download a moment later, and would find nothing
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
