"use strict";
(async function(){
  const response=await fetch('/api/founder-onboarding',{credentials:'same-origin'});
  const state=await response.json();
  if(!response.ok||!state.confirmed){location.replace('/onboarding');return;}
  localStorage.setItem('acc-explicit-storage-owner-v1',JSON.stringify({manifest_sha256:state.manifest_sha256,owner:state.owner}));
  const name=state.confirmed.answers?.name||state.answers.name;
  const profile=document.querySelector('.profile');
  if(profile){profile.querySelector('strong').textContent=name;profile.querySelector('.avatar').textContent=name.trim().slice(0,2).toUpperCase();profile.querySelector(':scope > div > span').textContent='Isolated founder test';}
  const pill=document.querySelector('.local-pill');if(pill)pill.textContent='Isolated founder test · no paid AI';
  const script=document.createElement('script');script.src='/app.js';document.head.append(script);
})();
