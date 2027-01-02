// Small rules for what comes in from outside: a settings file, and a time that somebody gives.
import fs from 'node:fs';

// Windows PowerShell saves UTF-8 with a byte order mark, or UTF-16. The hooks read all of them, so the Gardener does too.
export function readText(file){
 const b=fs.readFileSync(file);
 const text=b[0]===0xff&&b[1]===0xfe?b.toString('utf16le'):b[0]===0xfe&&b[1]===0xff?Buffer.from(b.subarray(0,b.length&~1)).swap16().toString('utf16le'):b.toString('utf8');
 return text.replace(/^\uFEFF/,'');
}

// A date, or a date with a time, that the programs can read (`Date.parse`). JavaScript also takes words such as "chat 5" for a date; here they are none.
const ISO=/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?: ?(?:Z|[+-]\d{2}(?::?\d{2})?))?)?$/i;
export const isTime=v=>{
 if(typeof v!=='string'||!ISO.test(v.trim()))return false;
 const day=new Date(`${v.trim().slice(0,10)}T00:00:00Z`),hour=Number(v.trim().slice(11,13)||0),minute=Number(v.trim().slice(14,16)||0);
 return !Number.isNaN(day.getTime())&&day.toISOString().slice(0,10)===v.trim().slice(0,10)&&hour<24&&minute<60&&!Number.isNaN(Date.parse(v));
};
