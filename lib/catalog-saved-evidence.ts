import {extractIbuEvidence} from './catalog-research';
import type {SearchOutcome} from './catalog-search';

/** Parse already retained evidence without a provider request or changing a stored draft. */
export function restoredSearchEvidence(outcome:SearchOutcome):SearchOutcome{
 if(Array.isArray(outcome.ibuEvidence))return outcome;
 const identity=outcome.identity||outcome.candidateIdentity;
 const ibuEvidence=extractIbuEvidence(outcome.searchPro?.pages||[],identity?.name||'',identity?.brewery||'',outcome.review?.identity==='matched');
 return {...outcome,ibuEvidence,...(outcome.review?{review:{...outcome.review,ibuEvidence}}:{})};
}
