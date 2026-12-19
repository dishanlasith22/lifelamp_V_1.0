// Read a My Stars trait QR that someone made for me (e.g. at a job interview). The QR is decoded in the browser
// (camera, photo or pasted text); the sealed text goes to the server, which opens it only for the LifeLamp user
// it was made for. Nothing is shown to anyone else.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Camera, ImageUp, Info, ScanLine, ShieldCheck } from 'lucide-react';
import { endpoints } from '../api/endpoints.js';
import { useAuth } from '../lib/auth.jsx';
import { canUseCamera, readQr, readQrFromFile } from '../lib/qrScan.js';
import { Button } from '../components/ui/Button.jsx';
import { Card } from '../components/ui/Card.jsx';
import { Rating } from '../components/stars/StarsTraits.jsx';
import { QrError } from '../components/stars/StarsQr.jsx';
import NotFound from './NotFound.jsx';

const GROUPS = ['character', 'abilities', 'feelings', 'lifestyle', 'work', 'social'];

function CameraScanner({ onText, onStop }) {
  const { t } = useTranslation();
  const video = useRef(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let stream;
    let timer;
    let stopped = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
          audio: false,
        });
        if (stopped) return;
        video.current.srcObject = stream;
        await video.current.play();
        const tick = async () => {
          if (stopped) return;
          const text = video.current?.readyState >= 2 ? await readQr(video.current).catch(() => null) : null;
          if (text && !stopped) onText(text);
          else timer = setTimeout(tick, 300);
        };
        tick();
      } catch {
        setFailed(true);
      }
    })();
    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((tr) => tr.stop());
    };
  }, [onText]);
  return (
    <div className="space-y-2">
      {failed ? (
        <p className="text-sm text-red-700 dark:text-red-300">{t('stars.qr.read.cameraFailed')}</p>
      ) : (
        <video
          ref={video}
          className="aspect-square w-full max-w-sm rounded-2xl bg-black object-cover"
          playsInline
          muted
        />
      )}
      <Button variant="ghost" onClick={onStop}>
        {t('common.cancel')}
      </Button>
    </div>
  );
}

function Reading({ reading }) {
  const { t, i18n } = useTranslation();
  const [y, m, d] = reading.birthDate.split('-').map(Number);
  const birth = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(i18n.language, {
    timeZone: 'UTC',
    dateStyle: 'long',
  });
  const byGroup = GROUPS.map((g) => [g, reading.traits.filter((tr) => tr.group === g)]).filter(
    ([, l]) => l.length,
  );
  return (
    <Card className="space-y-4 p-4">
      <div className="flex items-start gap-2">
        <ShieldCheck className="mt-0.5 size-5 shrink-0 text-emerald-600 dark:text-emerald-300" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold">{t('stars.qr.read.verified', { name: reading.owner })}</h2>
          <p className="text-sm text-muted">
            {t('stars.qr.read.madeOn', {
              date: new Date(reading.createdAt).toLocaleDateString(i18n.language),
            })}{' '}
            · {t('stars.qr.until', { date: new Date(reading.expiresAt).toLocaleDateString(i18n.language) })}
          </p>
        </div>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">{t('stars.qr.read.piUsername')}</dt>
        <dd className="font-semibold">@{reading.owner}</dd>
        <dt className="text-muted">{t('stars.qr.read.birthDate')}</dt>
        <dd className="font-semibold">
          {birth} <span className="font-normal text-muted">({t('stars.qr.read.birthGiven')})</span>
        </dd>
      </dl>
      {byGroup.map(([g, list]) => (
        <div key={g}>
          <h3 className="mb-1 text-sm font-semibold">{t(`stars.traits.group.${g}`)}</h3>
          <ul className="divide-y divide-line">
            {list.map((tr) => (
              <li key={tr.key} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                <span>{t(`stars.traits.name.${tr.key}`)}</span>
                <Rating value={tr.rating} tendency={tr.tendency} />
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="flex gap-2 rounded-2xl bg-chip p-3 text-sm">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden /> {t('stars.qr.read.note')}
      </p>
    </Card>
  );
}

export default function ReadTraitQr() {
  const { t } = useTranslation();
  const { session } = useAuth();
  const [mode, setMode] = useState(null); // 'camera' | null
  const [paste, setPaste] = useState('');
  const [noQr, setNoQr] = useState(false);
  const read = useMutation({ mutationFn: (code) => endpoints.readTraitQr(code) });
  const fileInput = useRef(null);
  const onText = useRef((text) => {
    setMode(null);
    setNoQr(false);
    read.mutate(text);
  }).current;

  if (!session?.features?.stars) return <NotFound />;

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await readQrFromFile(file).catch(() => null);
    if (text) onText(text);
    else setNoQr(true);
  };

  return (
    <div className="space-y-4">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <ScanLine className="size-6 text-accent" aria-hidden /> {t('stars.qr.read.title')}
        </h1>
        <p className="text-muted">{t('stars.qr.read.intro', { name: session?.user?.piUsername ?? '' })}</p>
      </header>

      <Card className="space-y-3 p-4">
        {mode === 'camera' ? (
          <CameraScanner onText={onText} onStop={() => setMode(null)} />
        ) : (
          <div className="flex flex-wrap gap-2">
            {canUseCamera() && (
              <Button onClick={() => setMode('camera')}>
                <Camera className="size-4" aria-hidden /> {t('stars.qr.read.scan')}
              </Button>
            )}
            <Button variant="secondary" onClick={() => fileInput.current?.click()}>
              <ImageUp className="size-4" aria-hidden /> {t('stars.qr.read.photo')}
            </Button>
            <input ref={fileInput} type="file" accept="image/*" className="hidden" onChange={onFile} />
          </div>
        )}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (paste.trim()) onText(paste.trim());
          }}
        >
          <label className="sr-only" htmlFor="qr-paste">
            {t('stars.qr.read.pasteLabel')}
          </label>
          <input
            id="qr-paste"
            className="h-10 min-w-0 flex-1 rounded-[10px] border border-line bg-card px-3 text-sm"
            placeholder={t('stars.qr.read.pasteLabel')}
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          <Button type="submit" variant="secondary" disabled={!paste.trim()}>
            {t('stars.qr.read.open')}
          </Button>
        </form>
        {noQr && <p className="text-sm text-red-700 dark:text-red-300">{t('stars.qr.read.noQr')}</p>}
        {read.isPending && <p className="text-sm text-muted">{t('common.loading')}</p>}
        <QrError error={read.error} />
      </Card>

      {read.data?.reading && <Reading reading={read.data.reading} />}

      <Link to="/stars" className="text-sm font-semibold text-brand-700 dark:text-brand-200">
        {t('common.back')}
      </Link>
    </div>
  );
}
