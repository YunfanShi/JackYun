import type { Metadata } from 'next';
import DesktopAiWorkspace from '@/components/ai/desktop-ai-workspace';

export const metadata: Metadata = {
  title: 'JackYun AI',
  description: '本地大模型直连与个人 API 免登录的 JackYun AI 工作台。',
};

export default async function AiPage({
  searchParams,
}: {
  searchParams: Promise<{ prompt?: string; conv?: string }>;
}) {
  const { prompt, conv } = await searchParams;
  return (
    <DesktopAiWorkspace
      initialPrompt={typeof prompt === 'string' ? prompt.slice(0, 4000) : ''}
      initialConversationId={typeof conv === 'string' ? conv.slice(0, 120) : ''}
    />
  );
}
