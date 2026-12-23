// Synthetic browser-level verification of the enterprise upgrade. No hosted Supabase or real files.
import assert from 'node:assert/strict';
const {chromium}=await import(process.env.PILOT_PLAYWRIGHT || 'playwright-core');
const base='http://localhost:3100';
const project=process.env.PILOT_PROJECT_ID, month=process.env.PILOT_MONTH_END, filing=process.env.PILOT_FILING_ID;
assert.match(project||'',/^[a-f0-9-]{36}$/); assert.match(month||'',/^\d{4}-\d{2}-\d{2}$/);
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
async function login(user,password='x'){
  const ctx=await browser.newContext();const page=await ctx.newPage();page.setDefaultTimeout(60000);
  await page.goto(base+'/login'); await page.fill('input[name=email]',user+'@ada.test');await page.fill('input[name=password]',password);await page.click('button[type=submit]');
  await page.waitForURL('**/dashboard**');await page.locator('main').waitFor({state:'visible'});return {ctx,page}
}
const report=base+'/reports?report=aging&to='+month;
async function correctionPanel(page){await page.goto(report); await page.getByText('Four-eyes receivables corrections',{exact:true}).click()}
async function submitAction(page, button){ const response=page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/reports');await page.getByRole('button',{name:button}).click();assert.ok((await response).status()<400,'server action response'); }
try {
  const ceo=await login('ceo');
  const projectResponse=await ceo.page.goto(base+'/projects/'+project);
  try { await ceo.page.locator('[data-testid=project-document-browser]').waitFor({timeout:45000}); } catch(e) { console.log('Project page diagnostic', projectResponse?.status(), ceo.page.url(), (await ceo.page.locator('body').innerText()).slice(0,1200)); await ceo.page.screenshot({path:process.env.PILOT_SCREENSHOT}); throw e; }
  assert.equal(await ceo.page.locator('[data-testid=pdf-view]').count(),0,'only selected files load');
  await ceo.page.getByRole('button',{name:/Synthetic project PDF/}).click();
  const pdf=ceo.page.locator('[data-testid=pdf-view]');await pdf.waitFor();
  const url=await pdf.getAttribute('src');assert.ok(url?.includes('token='),'short-lived signed link expected');
  const bytes=await (await ceo.ctx.request.get(url)).body();assert.equal(bytes.subarray(0,5).toString(),'%PDF-');assert.ok(bytes.includes(Buffer.from('ADA synthetic document')));
  await ceo.page.evaluate(()=>document.fonts.ready);await pdf.scrollIntoViewIfNeeded();await ceo.page.screenshot({path:process.env.PILOT_SCREENSHOT,fullPage:false}); console.log('PASS actual stored PDF opened inline from project shelf; bytes matched the synthetic file.');
  const tech=await login('tech_staff');await tech.page.goto(base+'/projects/'+project);assert.equal(await tech.page.getByRole('button',{name:/Synthetic project PDF/}).count(),0);await tech.ctx.close();console.log('PASS other division cannot open the project file card.');
  const fin=await login('fin');
  try { await correctionPanel(fin.page);await fin.page.getByText('Closed receivables snapshot',{exact:false}).first().waitFor({state:'attached'});
  await fin.page.selectOption('select[name=snapshot]',{index:0});await fin.page.fill('input[name=balance]','850');await fin.page.fill('input[name=reason]','Synthetic correction');await fin.page.fill('input[name=evidence]','Fixture evidence reference');
  await submitAction(fin.page,'Request scoped correction');
  await correctionPanel(fin.page);await submitAction(fin.page,'Confirm finance review');
  await correctionPanel(fin.page);await fin.page.getByText('Awaiting executive',{exact:false}).first().waitFor({state:'attached'});
  assert.equal(await fin.page.getByRole('button',{name:'Approve and append restatement'}).count(),0);console.log('PASS finance can request/review but cannot apply its own correction.'); } catch(e) { console.log('Finance page diagnostic', fin.page.url(), (await fin.page.locator('body').textContent()).slice(0,3200)); await fin.page.screenshot({path:process.env.PILOT_SCREENSHOT.replace('.png','-finance.png')}); throw e; }
  await correctionPanel(ceo.page);await submitAction(ceo.page,'Approve and append restatement');
  await correctionPanel(ceo.page);await ceo.page.locator('article strong').filter({hasText:'Applied'}).waitFor({state:'attached'});
  assert.ok((await ceo.page.locator('main').textContent()).includes('850.00'));assert.ok((await ceo.page.locator('main').textContent()).includes('1,000.00'));
  console.log('PASS different executive applied exact corrected balance while original amount remains visible.');
  // The same browser entry points used by staff, using only synthetic users and documents.
  await ceo.page.goto(base+'/documents?q=Synthetic');
  const fileLink=ceo.page.getByRole('link',{name:'Synthetic unfiled report',exact:true});
  await fileLink.waitFor({state:'attached'});
  const filingGroup=fileLink.locator('xpath=ancestor::details');
  assert.ok(await filingGroup.evaluate(el=>el.open),'folder should initially be expanded');
  assert.equal(await fileLink.getAttribute('href'),'/documents/'+filing);
  assert.ok(await ceo.page.getByText('Web / Report',{exact:false}).count());
  await ceo.page.goto(base+'/documents/'+filing);
  await ceo.page.selectOption('select[name=project]',project);
  const fileResponse=ceo.page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/documents/'+filing);
  await ceo.page.getByRole('button',{name:'File in project',exact:true}).click();assert.ok((await fileResponse).status()<400);
  await ceo.page.goto(base+'/projects/'+project+'#project-documents');
  await ceo.page.getByRole('button',{name:/Synthetic unfiled report/}).waitFor();
  console.log('PASS central folder search, original document filing, project shelf linkage.');
  await ceo.page.goto(base+'/documents/new');
  await ceo.page.locator('[data-testid=new-document][data-ready=true]').waitFor({state:'attached'});
  await ceo.page.getByLabel('Upload a file I already have',{exact:false}).check();
  await ceo.page.fill('input[name=title]','Synthetic classified import');
  await ceo.page.selectOption('select[name=classification]','confidential');
  const webDiv=await ceo.page.locator('select[name=division] option').evaluateAll(opts=>opts.find(o=>/web/i.test(o.textContent))?.value);
  await ceo.page.selectOption('select[name=division]',webDiv);
  await ceo.page.fill('textarea[name=description]','Synthetic source reference only');
  const fs=await import('node:fs/promises');
  await ceo.page.locator('input[type=file]').setInputFiles({name:'synthetic-import.pdf',mimeType:'application/pdf',buffer:await fs.readFile(process.env.PILOT_ORIGINAL_FILE)});
  await ceo.page.getByRole('button',{name:'Upload',exact:true}).click();
  await ceo.page.waitForURL(/\/documents\/[a-f0-9-]{36}/);
  await ceo.page.getByText('Synthetic classified import',{exact:true}).first().waitFor({state:'attached'});
  assert.ok((await ceo.page.locator('main').textContent()).includes('confidential'));
  console.log('PASS actual classified PDF upload and source notes through document registration.');

  await ceo.page.goto(base+'/staff/new');
  await ceo.page.fill('input[name=full_name]','Synthetic New Staff');
  await ceo.page.fill('input[name=email]','outsider@ada.test');
  const createResponse=ceo.page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/staff/new');
  await ceo.page.getByRole('button',{name:'Create staff record'}).click();assert.ok((await createResponse).status()<400);
  await ceo.page.goto(base+'/staff');
  await ceo.page.getByRole('link',{name:'Synthetic New Staff'}).waitFor({state:'attached'});
  await ceo.page.goto(base+(await ceo.page.getByRole('link',{name:'Synthetic New Staff'}).getAttribute('href')));
  await ceo.page.selectOption('select[name=role]',{label:'Division Staff'});
  const scope=ceo.page.locator('select[name=division]');
  const webScope=await scope.locator('option').evaluateAll(opts=>opts.find(o=>/web/i.test(o.textContent))?.value);
  assert.ok(webScope);
  await scope.selectOption(webScope);
  await ceo.page.fill('input[name=reason]','Synthetic onboarding');
  const staffUrl=ceo.page.url();
  async function staffAction(button){const response=ceo.page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===new URL(staffUrl).pathname);await ceo.page.getByRole('button',{name:button,exact:true}).click();assert.ok((await response).status()<400);await ceo.page.goto(staffUrl);}
  await staffAction('Assign role');
  await ceo.page.getByText('Synthetic onboarding',{exact:true}).waitFor({state:'attached'});
  // Before acceptance, the provider has not confirmed this account; activation stays blocked.
  await staffAction('Activate verified login');
  assert.ok(await ceo.page.getByRole('button',{name:'Activate verified login'}).count());
  const inviteCtx=await browser.newContext();const invite=await inviteCtx.newPage();invite.setDefaultTimeout(60000);
  await invite.goto(base+'/auth/accept-invite');
  const chosen='synthetic-password-2026';
  async function attempt(code){
    await invite.fill('input[name=email]','outsider@ada.test');await invite.fill('input[name=code]',code);
    await invite.fill('input[name=password]',chosen);await invite.fill('input[name=confirm]',chosen);
    const res=invite.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/auth/accept-invite');
    await invite.getByRole('button',{name:'Accept invitation'}).click();assert.ok((await res).status()<400);
  }
  await attempt('11111111');await invite.waitForURL('**/auth/accept-invite**');
  // A real stand-in OTP verification and password update, followed by session logout.
  await invite.goto(base+'/auth/accept-invite');await attempt('12345678');
  await invite.waitForURL('**/IMR/login**');await inviteCtx.close();
  await staffAction('Activate verified login');
  await ceo.page.getByRole('button',{name:'Suspend account access'}).waitFor({state:'attached'});
  const newcomer=await login('outsider',chosen);
  await newcomer.page.goto(base+'/projects/'+project);
  await newcomer.page.getByRole('button',{name:/Synthetic project PDF/}).waitFor();
  await staffAction('Suspend account access');
  await ceo.page.getByRole('button',{name:'Restore account access'}).waitFor({state:'attached'});
  await newcomer.page.goto(base+'/dashboard');
  await newcomer.page.waitForURL('**/no-access**');
  await newcomer.ctx.close();
  console.log('PASS staff creation, scoped role, invitation verification/password setup, verified activation, new user access, and immediate suspension.');

} finally { await browser.close(); }
