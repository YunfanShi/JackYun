'use strict';
// Keep old M- records ambiguous: only explicit tri-state evidence is trusted.
function normalizePointRecall(value, totalHint) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.hinted)) return undefined;
  const total = Number(totalHint || value.total);
  if (!Number.isInteger(total) || total < 1 || total > 12) return undefined;
  const valid = list => [...new Set((Array.isArray(list)?list:[]).map(Number).filter(n=>Number.isInteger(n)&&n>=1&&n<=total))].sort((a,b)=>a-b);
  const missed=valid(value.missed);
  const hinted=valid(value.hinted).filter(n=>!missed.includes(n));
  const independent=valid(value.independent).filter(n=>!missed.includes(n)&&!hinted.includes(n));
  return {total,independent,hinted,missed};
}
function pointRecallGrade(grade, evidence) {
  if (!evidence) return grade;
  if (evidence.missed.length===evidence.total) return 1;
  if (evidence.hinted.length || evidence.missed.length) return Math.min(2,Math.max(grade, evidence.independent.length||evidence.hinted.length?2:1));
  return grade;
}
module.exports={normalizePointRecall,pointRecallGrade};
