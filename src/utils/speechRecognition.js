const SpeechRecognitionCtor =
  typeof window !== 'undefined'
    ? window.SpeechRecognition || window.webkitSpeechRecognition
    : null;

const createRecognition = () => {
  if (!SpeechRecognitionCtor) 
    return null;

  const rec = new SpeechRecognitionCtor(); //Now the browser will listen to the user's voice.
  rec.lang = 'en-IN';
  rec.continuous = false; // after one sentence the mic will be automatically stopped.if true, the mic will keep listening until the user stops it.
  rec.interimResults = false;//avoid the temporary results..Dhi Dhivv Dhivyaa..
  rec.maxAlternatives = 1;//only one result will be returned.if it is 3,mail- Male,mail,main 
  return rec;
};

export const rec = createRecognition();

export default rec;