export const scenarios={
 light2:[2,8000,1200,2],light3:[3,8000,1200,4],
 deep12:[8,12000,2000,12],deep24:[8,24000,4000,16],deepHigh:Object.freeze([8,24000,4000,24])
};
// Application cost model in micro-USD. Reserve final generation before an exploration.
export function allowance(name,finalOutputReserve){
 const [calls,input,output,tools]=scenarios[name];
 const full=input*5+output*30,usdMicros=full*calls;
 let left={calls,input:input*calls,output:output*calls,tools,usdMicros},active=false,done=false;
 const finish=finalOutputReserve??(name==="deepHigh"?8000:output);
 if(finish!==output&&(name!=="deepHigh"||finish!==8000))throw Error("final reserve");
 const canExplore=()=>left.calls>=2&&left.output>=finish+output&&left.input>=2*input&&
    left.usdMicros>=full+input*5+finish*30;
 const outputLimit=final=>final?finish:output;
 return {remaining:()=>({...left}),canExplore,outputLimit,reserve(final=false){
   const cap=outputLimit(final),cost=input*5+cap*30;
   if(done||active||left.calls<1||left.input<input||left.output<cap||left.usdMicros<cost||(!final&&!canExplore()))throw Error("reserve");
   active=true;
   left.calls--;left.input-=input;left.output-=cap;left.usdMicros-=cost;
   let settled=false;
   return (a,z,n=0)=>{
     if(settled||![a,z,n].every(x=>Number.isSafeInteger(x)&&x>=0)||a>input||z>cap||n>left.tools||(final&&n))throw Error("usage");
     settled=true;active=false;done=final;
     left.tools-=n;left.input+=input-a;left.output+=cap-z;left.usdMicros+=cost-a*5-z*30;
   };
 }};
}
