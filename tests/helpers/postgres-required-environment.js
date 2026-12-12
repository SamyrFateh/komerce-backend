'use strict';
// A direct Jest invocation in CI must not turn a PostgreSQL test into a skip.
// Unit jobs do not need PostgreSQL; only files explicitly declaring the dependency
// are gated. Outside CI the existing local skip behavior remains available.
const fs=require('node:fs');
const {TestEnvironment}=require('jest-environment-node');
class PostgresRequiredEnvironment extends TestEnvironment {
  constructor(config,context){
    super(config,context);
    if(['true','1'].includes(String(process.env.CI).toLowerCase())&&!process.env.DATABASE_URL?.trim()){
      const source=fs.readFileSync(context.testPath,'utf8');
      if(/@test-requires\s+postgres\b/.test(source)){
        throw Error('CI_POSTGRES_REQUIRED: '+context.testPath+' requires DATABASE_URL');
      }
    }
  }
}
module.exports=PostgresRequiredEnvironment;
