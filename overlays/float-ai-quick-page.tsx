'use client';

import { useEffect, useState } from 'react';
import DesktopAiEverywhere from '@/components/ai/desktop-ai-everywhere';
import { desktopTranslation, detectDesktopLang } from '@/lib/desktop-i18next';

export default function FloatAiQuickPage() {
  const [params, setParams] = useState<{ prompt: string; context: string; contextLabel: string; ready: boolean }>({
    prompt: '',
    context: '',
    contextLabel: '',
    ready: false,
  });

  useEffect(() => {
    const t = desktopTranslation(detectDesktopLang(), 'quickAi');
    const sp = new URLSearchParams(window.location.search);
    const prompt = sp.get('prompt') || '';
    const rawContext = sp.get('context') || '';
    const noteFile = sp.get('note') || '';

    if (noteFile && !rawContext) {
      void (async () => {
        try {
          const res = await fetch('/__desktop/v1/notes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'read', filename: noteFile }),
          });
          if (res.ok) {
            const j = await res.json();
            const noteText = String(j?.result?.note?.content || '').slice(0, 3500);
            setParams({
              prompt,
              context: noteText,
              contextLabel: t('noteContext', { name: noteFile }),
              ready: true,
            });
            return;
          }
        } catch {
          // Fallback below
        }
        setParams({ prompt, context: rawContext, contextLabel: '', ready: true });
      })();
      return;
    }

    setParams({
      prompt,
      context: rawContext,
      contextLabel: rawContext ? t('workspaceContext') : '',
      ready: true,
    });
  }, []);

  if (!params.ready) return null;
  return (
    <DesktopAiEverywhere
      embedded
      initialPrompt={params.prompt}
      initialContext={params.context}
      initialContextLabel={params.contextLabel}
    />
  );
}
