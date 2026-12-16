import test from 'node:test'
import assert from 'node:assert/strict'
import {beginStudentGoogleAuth} from '../../src/student/accountAuth.js'

const session={user:{is_anonymous:true}}
const redirectTo='https://example.invalid/app/'
const fixture=()=>{
  const calls=[]
  return {calls,auth:{
    linkIdentity:async args=>{calls.push(['link',args]);return {data:{url:'link'}}},
    signInWithOAuth:async args=>{calls.push(['login',args]);return {data:{url:'login'}}}
  }}
}
test('a guest with reservations links rather than replacing their session',async()=>{
  const {auth,calls}=fixture()
  assert.deepEqual(await beginStudentGoogleAuth(auth,{session,redirectTo,hasGuestRecords:true,mode:'link'}),{url:'link'})
  assert.equal(calls[0][0],'link')
  assert.equal(calls[0][1].provider,'google')
})
test('returning account sign-in is permitted only with confirmed empty guest history',async()=>{
  for(const hasGuestRecords of [true,undefined,null]){
    const {auth,calls}=fixture()
    await assert.rejects(beginStudentGoogleAuth(auth,{session,redirectTo,hasGuestRecords,mode:'login'}),/guest_records_need_linking/)
    assert.equal(calls.length,0)
  }
  const {auth,calls}=fixture()
  await beginStudentGoogleAuth(auth,{session,redirectTo,hasGuestRecords:false,mode:'login'})
  assert.equal(calls[0][0],'login')
})
test('teacher or other non-guest session is never replaced by the helper',async()=>{
  const {auth,calls}=fixture()
  await assert.rejects(beginStudentGoogleAuth(auth,{session:{user:{is_anonymous:false}},redirectTo,mode:'link'}),/guest_session_required/)
  assert.equal(calls.length,0)
})
test('provider failure is returned without a fallback sign-out or session reset',async()=>{
  const {auth,calls}=fixture()
  auth.linkIdentity=async()=>({error:new Error('provider_disabled')})
  await assert.rejects(beginStudentGoogleAuth(auth,{session,redirectTo,mode:'link'}),/provider_disabled/)
  assert.equal(calls.length,0)
})
