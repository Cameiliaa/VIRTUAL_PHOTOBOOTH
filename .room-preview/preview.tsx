import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { RoomSetup } from '../src/components/RoomSetup';
function Preview(){const [value,setValue]=useState({maxParticipants:4,photoCount:4,templateId:'classic'});return <RoomSetup value={value} onChange={setValue} onCreate={()=>{}} onBack={()=>{}} busy={false} error=""/>;}
createRoot(document.getElementById('app')!).render(<Preview/>);
