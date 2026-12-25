import { PROTOCOL, success, failure, type RequestOf } from '@cool-note/contracts'
export const sampleSave = {
  protocol: PROTOCOL, sessionId: 'session', requestId: 'request-41', docId: 'log', baseRev: 1,
  leaseEpoch: 1, editSeq: 41, diskToken: 'first', opId: 'commit-41', content: '线程池参数'
} satisfies RequestOf<'document.save'>
export const receipt41 = success('document.save', sampleSave.requestId, {
  opId: sampleSave.opId, docId: sampleSave.docId, rev: 2, diskToken: 'second', committedEditSeq: 41, savedAt: 1000
})
export const conflict = failure('document.save', 'request-42', 'CONFLICT', {
  entityId: 'log', latestRev: 3, actions: ['saveCopy','reload']
})
