export function openAITransport(key,fetcher){
  if(!key || typeof fetcher!=="function")throw Error("transport disabled");
  return async(url,body,options)=>{
    if(url!=="https://api.openai.com/v1/responses"||body.model!=="gpt-5.5"||body.store!==false)throw Error("destination");
    const result=await fetcher(url,{...options,method:"POST",redirect:"error",headers:{
      authorization:"Bearer "+key,"content-type":"application/json"
    },body:JSON.stringify(body)});
    if(!result.ok)throw Error("provider "+result.status);
    return result.json();
  };
}
