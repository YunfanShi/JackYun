type Trace = { call: { name: string }; output: { pendingApproval?: boolean; rejected?: boolean; error?: string; result?: unknown } };

/** Tool outcomes are stored separately from the model's message text. */
export function formatToolFeedback(trace: Trace[] | undefined, lang: 'zh' | 'en' = 'zh'): string {
  if (!trace?.length) return '';
  const isEn = lang === 'en';
  return trace.map(({ call, output }) => {
    const result = output.result && typeof output.result === 'object' ? output.result as Record<string, unknown> : null;
    const state = output.pendingApproval
      ? (isEn ? 'awaiting user confirmation, not executed yet' : '等待用户确认，尚未执行')
      : output.rejected
        ? (isEn ? 'rejected by user, not executed' : '用户已拒绝，未执行')
        : output.error || result?.ok === false || result?.success === false
          ? (isEn ? 'execution failed' : '执行失败')
          : output.result !== undefined
            ? (isEn ? 'executed, result returned' : '已执行，结果已返回')
            : (isEn ? 'unknown status, cannot confirm success' : '状态未知，不能认定成功');
    const error = output.error || (typeof result?.error === 'string' ? result.error : '');
    return isEn
      ? `Tool ${call.name}: ${state}${error ? ` (${error.slice(0, 200)})` : ''}`
      : `工具 ${call.name}：${state}${error ? `（${error.slice(0, 200)}）` : ''}`;
  }).join('\n');
}
