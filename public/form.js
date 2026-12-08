const fmt = n => '₹' + Math.round(n).toLocaleString('en-IN');
const amt = document.getElementById('amt'), err = document.getElementById('err');
function calc(){
  const v = Number(amt.value);
  if(!v || v < 300000 || v > 5000000){
    err.textContent = 'राशि ₹3,00,000 से ₹50,00,000 के बीच दर्ज करें।';
    ['pf','gst','tot'].forEach(i => document.getElementById(i).textContent = '–');
    return;
  }
  err.textContent = '';
  const pf = v * 0.03, g = pf * 0.18;
  document.getElementById('pf').textContent = fmt(pf);
  document.getElementById('gst').textContent = fmt(g);
  document.getElementById('tot').textContent = fmt(pf + g);
}
amt.addEventListener('input', calc); calc();

document.getElementById('enq').addEventListener('submit', e => {
  e.preventDefault();
  const m = document.getElementById('m').value.trim();
  if(!document.getElementById('n').value.trim() || !/^[6-9]\d{9}$/.test(m)){
    alert('कृपया सही नाम और 10 अंकों का मोबाइल नंबर दर्ज करें।');
    return;
  }
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true;
  fetch('/api/enquiry', {method:'POST', headers:{'content-type':'application/json'},
    body: JSON.stringify({name: document.getElementById('n').value.trim(), phone: m, amount_range: document.getElementById('a').value, website: ''})})
    .then(r => { if(!r.ok) throw new Error(r.status); document.getElementById('ok').style.display = 'block'; e.target.reset(); })
    .catch(() => alert('अनुरोध नहीं भेजा जा सका। कृपया दोबारा कोशिश करें या +91 94573 41290 पर कॉल करें।'))
    .finally(() => { btn.disabled = false; });
});

/* ===== आवेदन फॉर्म ===== */
const CONFIG = {
  UPI_ID: 'vk786yad-3@okhdfcbank',   // <-- यहाँ कंपनी का असली UPI ID लिखें
  PAYEE_NAME: 'Shri Krishna Financial Service',          // <-- खाते के अनुसार नाम
  APPLICATION_FEE: 3500,
  JOB_API_ENDPOINT: '/api/job',                 // <-- नौकरी के आवेदन भेजने का सर्वर URL (HTTPS)
  API_ENDPOINT: '/api/loan'                      // <-- अपने सर्वर का URL (HTTPS) जहाँ फॉर्म + फाइलें POST होंगी
};

const INDIA = {
 "Andhra Pradesh":"Visakhapatnam,Vijayawada,Guntur,Nellore,Kurnool,Rajahmundry,Tirupati,Kakinada,Kadapa,Anantapur,Eluru,Ongole,Machilipatnam,Srikakulam,Vizianagaram",
 "Arunachal Pradesh":"Itanagar,Naharlagun,Pasighat,Tawang,Ziro,Bomdila,Tezu,Along,Changlang,Roing",
 "Assam":"Guwahati,Silchar,Dibrugarh,Jorhat,Nagaon,Tinsukia,Tezpur,Bongaigaon,Dhubri,Diphu,Goalpara,Karimganj,Sivasagar,Barpeta",
 "Bihar":"Patna,Gaya,Bhagalpur,Muzaffarpur,Purnia,Darbhanga,Bihar Sharif,Arrah,Begusarai,Katihar,Munger,Chhapra,Samastipur,Hajipur,Sasaram,Motihari,Siwan,Saharsa,Buxar,Aurangabad",
 "Chhattisgarh":"Raipur,Bhilai,Bilaspur,Korba,Durg,Rajnandgaon,Raigarh,Jagdalpur,Ambikapur,Dhamtari,Mahasamund",
 "Goa":"Panaji,Margao,Vasco da Gama,Mapusa,Ponda,Bicholim,Curchorem",
 "Gujarat":"Ahmedabad,Surat,Vadodara,Rajkot,Bhavnagar,Jamnagar,Gandhinagar,Junagadh,Anand,Nadiad,Morbi,Mehsana,Bharuch,Navsari,Valsad,Porbandar,Palanpur,Gandhidham,Surendranagar,Godhra",
 "Haryana":"Gurugram,Faridabad,Panipat,Ambala,Karnal,Hisar,Rohtak,Sonipat,Yamunanagar,Panchkula,Bhiwani,Sirsa,Jind,Kurukshetra,Rewari,Palwal",
 "Himachal Pradesh":"Shimla,Dharamshala,Solan,Mandi,Kullu,Hamirpur,Una,Bilaspur,Chamba,Nahan,Palampur,Manali",
 "Jharkhand":"Ranchi,Jamshedpur,Dhanbad,Bokaro Steel City,Deoghar,Hazaribagh,Giridih,Ramgarh,Medininagar,Chaibasa,Dumka,Phusro",
 "Karnataka":"Bengaluru,Mysuru,Hubballi,Mangaluru,Belagavi,Kalaburagi,Davanagere,Ballari,Vijayapura,Shivamogga,Tumakuru,Raichur,Udupi,Hassan,Mandya,Chitradurga,Bidar",
 "Kerala":"Thiruvananthapuram,Kochi,Kozhikode,Thrissur,Kollam,Kannur,Alappuzha,Palakkad,Malappuram,Kottayam,Kasaragod,Pathanamthitta,Idukki,Wayanad",
 "Madhya Pradesh":"Bhopal,Indore,Jabalpur,Gwalior,Ujjain,Sagar,Dewas,Satna,Ratlam,Rewa,Katni,Singrauli,Burhanpur,Khandwa,Morena,Bhind,Chhindwara,Vidisha,Damoh,Mandsaur,Neemuch,Hoshangabad",
 "Maharashtra":"Mumbai,Pune,Nagpur,Thane,Nashik,Aurangabad,Solapur,Kolhapur,Amravati,Navi Mumbai,Sangli,Jalgaon,Akola,Latur,Dhule,Ahmednagar,Chandrapur,Nanded,Satara,Ratnagiri,Beed,Yavatmal,Pimpri-Chinchwad,Kalyan-Dombivli,Vasai-Virar,Mira-Bhayandar",
 "Manipur":"Imphal,Thoubal,Bishnupur,Churachandpur,Kakching,Ukhrul,Senapati",
 "Meghalaya":"Shillong,Tura,Jowai,Nongstoin,Baghmara,Williamnagar",
 "Mizoram":"Aizawl,Lunglei,Champhai,Serchhip,Kolasib,Saiha",
 "Nagaland":"Kohima,Dimapur,Mokokchung,Tuensang,Wokha,Zunheboto,Mon",
 "Odisha":"Bhubaneswar,Cuttack,Rourkela,Berhampur,Sambalpur,Puri,Balasore,Bhadrak,Baripada,Jharsuguda,Jeypore,Angul,Koraput",
 "Punjab":"Ludhiana,Amritsar,Jalandhar,Patiala,Bathinda,Mohali,Pathankot,Hoshiarpur,Moga,Firozpur,Batala,Abohar,Phagwara,Kapurthala,Sangrur",
 "Rajasthan":"Jaipur,Jodhpur,Kota,Bikaner,Udaipur,Ajmer,Bhilwara,Alwar,Sikar,Sri Ganganagar,Bharatpur,Pali,Barmer,Tonk,Chittorgarh,Jhunjhunu,Hanumangarh,Dausa,Churu",
 "Sikkim":"Gangtok,Namchi,Gyalshing,Mangan,Rangpo",
 "Tamil Nadu":"Chennai,Coimbatore,Madurai,Tiruchirappalli,Salem,Tirunelveli,Erode,Vellore,Thoothukudi,Tiruppur,Thanjavur,Dindigul,Hosur,Nagercoil,Kanchipuram,Karur,Cuddalore",
 "Telangana":"Hyderabad,Secunderabad,Warangal,Nizamabad,Karimnagar,Khammam,Ramagundam,Mahbubnagar,Nalgonda,Adilabad,Siddipet",
 "Tripura":"Agartala,Udaipur,Dharmanagar,Kailashahar,Belonia,Ambassa",
 "Uttar Pradesh":"Lucknow,Kanpur,Ghaziabad,Agra,Varanasi,Meerut,Prayagraj,Bareilly,Aligarh,Moradabad,Saharanpur,Gorakhpur,Noida,Greater Noida,Firozabad,Jhansi,Muzaffarnagar,Mathura,Ayodhya,Rampur,Shahjahanpur,Farrukhabad,Mau,Hapur,Etawah,Mirzapur,Bulandshahr,Sambhal,Amroha,Hardoi,Fatehpur,Raebareli,Orai,Sitapur,Bahraich,Unnao,Jaunpur,Lakhimpur,Basti,Azamgarh,Budaun,Sultanpur,Deoria",
 "Uttarakhand":"Dehradun,Haridwar,Roorkee,Haldwani,Rudrapur,Kashipur,Rishikesh,Nainital,Pithoragarh,Almora,Mussoorie,Kotdwar",
 "West Bengal":"Kolkata,Howrah,Durgapur,Asansol,Siliguri,Bardhaman,Malda,Baharampur,Habra,Kharagpur,Shantipur,Darjeeling,Jalpaiguri,Cooch Behar,Bankura,Haldia,Raiganj,Krishnanagar",
 "Andaman and Nicobar Islands":"Port Blair,Diglipur,Rangat,Mayabunder",
 "Chandigarh":"Chandigarh",
 "Dadra and Nagar Haveli and Daman and Diu":"Silvassa,Daman,Diu,Amli",
 "Delhi":"New Delhi,Central Delhi,North Delhi,South Delhi,East Delhi,West Delhi,North East Delhi,North West Delhi,South West Delhi,Shahdara,Dwarka,Rohini,Najafgarh",
 "Jammu and Kashmir":"Srinagar,Jammu,Anantnag,Baramulla,Sopore,Kathua,Udhampur,Kupwara,Pulwama,Budgam,Rajouri,Poonch",
 "Ladakh":"Leh,Kargil",
 "Lakshadweep":"Kavaratti,Agatti,Minicoy,Amini",
 "Puducherry":"Puducherry,Karaikal,Mahe,Yanam"
};
const OTHER = '__other__';
const $ = id => document.getElementById(id);
const stateSel = $('state'), citySel = $('city');
Object.keys(INDIA).forEach(st => stateSel.add(new Option(st, st)));
stateSel.addEventListener('change', () => {
  citySel.length = 0;
  $('cityOtherWrap').style.display = 'none'; $('cityOther').value = '';
  if(!stateSel.value){ citySel.add(new Option('पहले राज्य चुनें','')); citySel.disabled = true; return; }
  citySel.add(new Option('शहर चुनें',''));
  INDIA[stateSel.value].split(',').sort((a,b)=>a.localeCompare(b)).forEach(c => citySel.add(new Option(c,c)));
  citySel.add(new Option('अन्य (मेरा शहर सूची में नहीं है)', OTHER));
  citySel.disabled = false;
});
citySel.addEventListener('change', () => {
  $('cityOtherWrap').style.display = citySel.value === OTHER ? 'block' : 'none';
});

/* फाइल अपलोड: कैमरा / गैलरी */
const files = {};
const MAX_MB = 5, OK_TYPES = ['image/jpeg','image/png','application/pdf'];
const DOC_TYPES = ['application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
document.querySelectorAll('.upl').forEach(box => {
  const key = box.dataset.key, prev = box.querySelector('.prev');
  const mk = capture => {
    const i = document.createElement('input');
    i.type = 'file';
    const imgOnly = !!box.dataset.imgonly, docs = !!box.dataset.docs;
    i.accept = capture ? 'image/*' : (imgOnly ? 'image/jpeg,image/png' : 'image/jpeg,image/png,application/pdf' + (docs ? ',.doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document' : ''));
    if(capture) i.setAttribute('capture', box.dataset.cam || 'environment');
    i.hidden = true; box.appendChild(i);
    i.addEventListener('change', () => handle(i.files[0], i));
    return i;
  };
  const camBtn = box.querySelector('[data-act=cam]');
  const cam = camBtn ? mk(true) : null, gal = mk(false);
  if(camBtn) camBtn.onclick = () => cam.click();
  box.querySelector('[data-act=file]').onclick = () => gal.click();
  function handle(f, input){
    if(!f) return;
    const okTypes = box.dataset.imgonly ? ['image/jpeg','image/png'] : (box.dataset.docs ? OK_TYPES.concat(DOC_TYPES) : OK_TYPES);
    if(!okTypes.includes(f.type)){ alert(box.dataset.imgonly ? 'केवल JPG या PNG फोटो चुनें।' : (box.dataset.docs ? 'केवल JPG, PNG, PDF, DOC या DOCX फाइल चुनें।' : 'केवल JPG, PNG या PDF फाइल चुनें।')); input.value=''; return; }
    if(f.size > MAX_MB*1024*1024){ alert('फाइल '+MAX_MB+' MB से छोटी होनी चाहिए।'); input.value=''; return; }
    files[key] = f; box.classList.remove('bad');
    prev.style.display = 'flex'; prev.textContent = '';
    if(!f.type.startsWith('image/')){ const d=document.createElement('div'); d.className='pdf'; d.textContent = f.type==='application/pdf' ? 'PDF' : 'DOC'; prev.appendChild(d); }
    else { const im=document.createElement('img'); im.alt='चुनी गई फोटो'; im.src=URL.createObjectURL(f); prev.appendChild(im); }
    const sp=document.createElement('span'); sp.textContent=f.name; prev.appendChild(sp);
    const rm=document.createElement('a'); rm.textContent='हटाएँ'; rm.onclick=()=>{ delete files[key]; if(cam) cam.value=''; gal.value=''; prev.style.display='none'; };
    prev.appendChild(rm);
  }
});

/* सत्यापन */
const fail = (el, msg) => { el.classList.add('bad'); return msg; };
function validate(){
  const f = $('loanForm'); const errs = [];
  f.querySelectorAll('.bad').forEach(e => e.classList.remove('bad'));
  f.querySelectorAll('[required]').forEach(el => {
    if(el.offsetParent === null) return;
    if(!el.value.trim()) errs.push(fail(el,'सभी * वाले खाने भरें।'));
  });
  if(!/^[6-9]\d{9}$/.test($('mobile').value)) errs.push(fail($('mobile'),'सही 10 अंकों का मोबाइल नंबर लिखें।'));
  if($('email').value && !/^\S+@\S+\.\S+$/.test($('email').value)) errs.push(fail($('email'),'सही ईमेल लिखें।'));
  const amt = Number($('loanAmt').value);
  if(amt < 300000 || amt > 5000000) errs.push(fail($('loanAmt'),'लोन राशि ₹3 लाख से ₹50 लाख के बीच हो।'));
  if($('dob').value){
    const age = (Date.now() - new Date($('dob').value)) / 31557600000;
    if(age < 18) errs.push(fail($('dob'),'आवेदक की उम्र कम से कम 18 वर्ष हो।'));
  }
  $('pan').value = $('pan').value.toUpperCase().trim();
  if(!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test($('pan').value)) errs.push(fail($('pan'),'पैन नंबर सही लिखें (जैसे ABCDE1234F)।'));
  if(!/^\d{9,18}$/.test($('accNo').value)) errs.push(fail($('accNo'),'खाता संख्या 9 से 18 अंकों की हो।'));
  if($('accNo').value !== $('accNo2').value) errs.push(fail($('accNo2'),'दोनों खाता संख्याएँ मेल नहीं खा रहीं।'));
  $('ifsc').value = $('ifsc').value.toUpperCase().trim();
  if(!/^[A-Z]{4}0[A-Z0-9]{6}$/.test($('ifsc').value)) errs.push(fail($('ifsc'),'IFSC कोड सही लिखें (जैसे SBIN0001234)।'));
  if(!/^\d{6}$/.test($('pin').value)) errs.push(fail($('pin'),'6 अंकों का पिन कोड लिखें।'));
  if(citySel.value === OTHER && !$('cityOther').value.trim()) errs.push(fail($('cityOther'),'अपने शहर का नाम लिखें।'));
  ['g1m','g2m'].forEach(id => { if(!/^[6-9]\d{9}$/.test($(id).value)) errs.push(fail($(id),'गारंटर का सही मोबाइल नंबर लिखें।')); });
  if($('g1m').value && $('g1m').value === $('g2m').value) errs.push(fail($('g2m'),'दोनों गारंटर के नंबर अलग-अलग हों।'));
  [['pan_card','पैन कार्ड'],['aadhaar_front','आधार (आगे)'],['aadhaar_back','आधार (पीछे)']].forEach(([k,n]) => {
    if(!files[k]){ document.querySelector('[data-key='+k+']').classList.add('bad'); errs.push(n+' की फोटो अपलोड करें।'); }
  });
  if(!$('agree').checked) errs.push('स्व-घोषणा पर सहमति (✔) दें।');
  return [...new Set(errs)];
}

/* भुगतान */
let appId = '';
const payDlg = $('pay');
function upiParams(){
  return 'pa='+encodeURIComponent(CONFIG.UPI_ID)+'&pn='+encodeURIComponent(CONFIG.PAYEE_NAME)+
    '&am='+CONFIG.APPLICATION_FEE.toFixed(2)+'&cu=INR&tn='+encodeURIComponent('Loan Application Fee '+appId)+'&tr='+encodeURIComponent(appId);
}
function openPayment(){
  appId = 'SK' + Date.now().toString().slice(-9);
  $('payId').textContent = appId; $('payee').textContent = CONFIG.PAYEE_NAME;
  const p = upiParams();
  $('upiGeneric').href = 'upi://pay?'+p;
  $('upiGpay').href = 'tez://upi/pay?'+p;
  $('upiPhonePe').href = 'phonepe://pay?'+p;
  $('upiPaytm').href = 'paytmmp://pay?'+p;
  const unset = /YOUR/i.test(CONFIG.UPI_ID);
  $('payWarn').style.display = unset ? 'block' : 'none';
  const qr = $('qr'); qr.textContent = '';
  if(window.QRCode && !unset) new QRCode(qr, {text:'upi://pay?'+p, width:170, height:170});
  $('utr').value=''; $('payDone').disabled = true;
  payDlg.showModal();
}
$('utr').addEventListener('input', e => {
  e.target.value = e.target.value.replace(/\D/g,'');
  $('payDone').disabled = e.target.value.length !== 12 || /YOUR/i.test(CONFIG.UPI_ID);
});
$('payClose').onclick = () => payDlg.close();

$('loanForm').addEventListener('submit', e => {
  e.preventDefault();
  const errs = validate(), box = $('formErr');
  if(errs.length){
    box.style.display='block'; box.textContent = errs.join(' ');
    const first = document.querySelector('#loanForm .bad'); if(first) first.scrollIntoView({behavior:'smooth',block:'center'});
    return;
  }
  box.style.display='none';
  openPayment();
});

$('payDone').addEventListener('click', async () => {
  const fd = new FormData($('loanForm'));
  fd.delete('undertaking');
  fd.set('application_id', appId); fd.set('application_fee', CONFIG.APPLICATION_FEE);
  fd.set('upi_utr', $('utr').value); fd.set('undertaking_accepted','yes'); fd.set('undertaking_time', new Date().toISOString());
  fd.set('documents', Object.entries(files).map(([k,f]) => k+': '+f.name).join(', '));
  let note = '';
  if(CONFIG.API_ENDPOINT){
    $('payDone').disabled = true; $('payDone').textContent = 'जमा हो रहा है…';
    try{
      const r = await fetch(CONFIG.API_ENDPOINT, {method:'POST', body:fd});
      if(!r.ok) throw new Error(r.status);
    }catch(err){
      alert('आवेदन जमा नहीं हो सका। इंटरनेट जाँचकर दोबारा कोशिश करें। अपना UTR संभाल कर रखें और info@skfscorporate.com पर ईमेल करें।');
      $('payDone').disabled = false; $('payDone').textContent = 'भुगतान हो गया, आवेदन जमा करें'; return;
    }
  } else {
    note = ' (डेमो मोड: सर्वर जुड़ा नहीं है, डेटा सेव नहीं हुआ)';
  }
  payDlg.close();
  $('loanForm').style.display = 'none';
  $('doneId').textContent = appId;
  $('doneMsg').textContent = 'आपका UTR ' + $('utr').value + ' दर्ज हो गया है। हमारी टीम भुगतान और दस्तावेज़ों की जाँच के बाद आपसे संपर्क करेगी।' + note;
  $('done').style.display = 'block'; $('done').focus();
  $('done').scrollIntoView({behavior:'smooth',block:'center'});
});

/* ===== नौकरी आवेदन ===== */
const DISTRICTS = {
 "Andhra Pradesh":"Alluri Sitharama Raju,Anakapalli,Ananthapuramu,Annamayya,Bapatla,Chittoor,Dr. B.R. Ambedkar Konaseema,East Godavari,Eluru,Guntur,Kakinada,Krishna,Kurnool,Nandyal,NTR,Palnadu,Parvathipuram Manyam,Prakasam,Sri Potti Sriramulu Nellore,Sri Sathya Sai,Srikakulam,Tirupati,Visakhapatnam,Vizianagaram,West Godavari,YSR Kadapa",
 "Arunachal Pradesh":"Anjaw,Changlang,Dibang Valley,East Kameng,East Siang,Kamle,Keyi Panyor,Kra Daadi,Kurung Kumey,Lepa Rada,Lohit,Longding,Lower Dibang Valley,Lower Siang,Lower Subansiri,Namsai,Pakke-Kessang,Papum Pare,Shi Yomi,Siang,Tawang,Tirap,Upper Siang,Upper Subansiri,West Kameng,West Siang",
 "Assam":"Bajali,Baksa,Barpeta,Biswanath,Bongaigaon,Cachar,Charaideo,Chirang,Darrang,Dhemaji,Dhubri,Dibrugarh,Dima Hasao,Goalpara,Golaghat,Hailakandi,Hojai,Jorhat,Kamrup,Kamrup Metropolitan,Karbi Anglong,Karimganj,Kokrajhar,Lakhimpur,Majuli,Morigaon,Nagaon,Nalbari,Sivasagar,Sonitpur,South Salmara-Mankachar,Tamulpur,Tinsukia,Udalguri,West Karbi Anglong",
 "Bihar":"Araria,Arwal,Aurangabad,Banka,Begusarai,Bhagalpur,Bhojpur,Buxar,Darbhanga,East Champaran,Gaya,Gopalganj,Jamui,Jehanabad,Kaimur,Katihar,Khagaria,Kishanganj,Lakhisarai,Madhepura,Madhubani,Munger,Muzaffarpur,Nalanda,Nawada,Patna,Purnia,Rohtas,Saharsa,Samastipur,Saran,Sheikhpura,Sheohar,Sitamarhi,Siwan,Supaul,Vaishali,West Champaran",
 "Chhattisgarh":"Balod,Baloda Bazar,Balrampur,Bastar,Bemetara,Bijapur,Bilaspur,Dantewada,Dhamtari,Durg,Gariaband,Gaurela-Pendra-Marwahi,Janjgir-Champa,Jashpur,Kabirdham,Kanker,Khairagarh-Chhuikhadan-Gandai,Kondagaon,Korba,Koriya,Mahasamund,Manendragarh-Chirmiri-Bharatpur,Mohla-Manpur-Ambagarh Chowki,Mungeli,Narayanpur,Raigarh,Raipur,Rajnandgaon,Sakti,Sarangarh-Bilaigarh,Sukma,Surajpur,Surguja",
 "Goa":"North Goa,South Goa",
 "Gujarat":"Ahmedabad,Amreli,Anand,Aravalli,Banaskantha,Bharuch,Bhavnagar,Botad,Chhota Udaipur,Dahod,Dang,Devbhoomi Dwarka,Gandhinagar,Gir Somnath,Jamnagar,Junagadh,Kheda,Kutch,Mahisagar,Mehsana,Morbi,Narmada,Navsari,Panchmahal,Patan,Porbandar,Rajkot,Sabarkantha,Surat,Surendranagar,Tapi,Vadodara,Valsad,Vav-Tharad",
 "Haryana":"Ambala,Bhiwani,Charkhi Dadri,Faridabad,Fatehabad,Gurugram,Hisar,Jhajjar,Jind,Kaithal,Karnal,Kurukshetra,Mahendragarh,Nuh,Palwal,Panchkula,Panipat,Rewari,Rohtak,Sirsa,Sonipat,Yamunanagar",
 "Himachal Pradesh":"Bilaspur,Chamba,Hamirpur,Kangra,Kinnaur,Kullu,Lahaul and Spiti,Mandi,Shimla,Sirmaur,Solan,Una",
 "Jharkhand":"Bokaro,Chatra,Deoghar,Dhanbad,Dumka,East Singhbhum,Garhwa,Giridih,Godda,Gumla,Hazaribagh,Jamtara,Khunti,Koderma,Latehar,Lohardaga,Pakur,Palamu,Ramgarh,Ranchi,Sahibganj,Seraikela Kharsawan,Simdega,West Singhbhum",
 "Karnataka":"Bagalkot,Ballari,Belagavi,Bengaluru Rural,Bengaluru Urban,Bidar,Chamarajanagar,Chikkaballapur,Chikkamagaluru,Chitradurga,Dakshina Kannada,Davanagere,Dharwad,Gadag,Hassan,Haveri,Kalaburagi,Kodagu,Kolar,Koppal,Mandya,Mysuru,Raichur,Ramanagara,Shivamogga,Tumakuru,Udupi,Uttara Kannada,Vijayanagara,Vijayapura,Yadgir",
 "Kerala":"Alappuzha,Ernakulam,Idukki,Kannur,Kasaragod,Kollam,Kottayam,Kozhikode,Malappuram,Palakkad,Pathanamthitta,Thiruvananthapuram,Thrissur,Wayanad",
 "Madhya Pradesh":"Agar Malwa,Alirajpur,Anuppur,Ashoknagar,Balaghat,Barwani,Betul,Bhind,Bhopal,Burhanpur,Chhatarpur,Chhindwara,Damoh,Datia,Dewas,Dhar,Dindori,Guna,Gwalior,Harda,Indore,Jabalpur,Jhabua,Katni,Khandwa,Khargone,Maihar,Mandla,Mandsaur,Mauganj,Morena,Narmadapuram,Narsinghpur,Neemuch,Niwari,Pandhurna,Panna,Raisen,Rajgarh,Ratlam,Rewa,Sagar,Satna,Sehore,Seoni,Shahdol,Shajapur,Sheopur,Shivpuri,Sidhi,Singrauli,Tikamgarh,Ujjain,Umaria,Vidisha",
 "Maharashtra":"Ahilyanagar (Ahmednagar),Akola,Amravati,Beed,Bhandara,Buldhana,Chandrapur,Chhatrapati Sambhajinagar (Aurangabad),Dharashiv (Osmanabad),Dhule,Gadchiroli,Gondia,Hingoli,Jalgaon,Jalna,Kolhapur,Latur,Mumbai City,Mumbai Suburban,Nagpur,Nanded,Nandurbar,Nashik,Palghar,Parbhani,Pune,Raigad,Ratnagiri,Sangli,Satara,Sindhudurg,Solapur,Thane,Wardha,Washim,Yavatmal",
 "Manipur":"Bishnupur,Chandel,Churachandpur,Imphal East,Imphal West,Jiribam,Kakching,Kamjong,Kangpokpi,Noney,Pherzawl,Senapati,Tamenglong,Tengnoupal,Thoubal,Ukhrul",
 "Meghalaya":"East Garo Hills,East Jaintia Hills,East Khasi Hills,Eastern West Khasi Hills,North Garo Hills,Ri Bhoi,South Garo Hills,South West Garo Hills,South West Khasi Hills,West Garo Hills,West Jaintia Hills,West Khasi Hills",
 "Mizoram":"Aizawl,Champhai,Hnahthial,Khawzawl,Kolasib,Lawngtlai,Lunglei,Mamit,Saitual,Serchhip,Siaha",
 "Nagaland":"Chümoukedima,Dimapur,Kiphire,Kohima,Longleng,Mokokchung,Mon,Niuland,Noklak,Peren,Phek,Shamator,Tseminyü,Tuensang,Wokha,Zunheboto",
 "Odisha":"Angul,Balangir,Balasore,Bargarh,Bhadrak,Boudh,Cuttack,Deogarh,Dhenkanal,Gajapati,Ganjam,Jagatsinghpur,Jajpur,Jharsuguda,Kalahandi,Kandhamal,Kendrapara,Kendujhar,Khordha,Koraput,Malkangiri,Mayurbhanj,Nabarangpur,Nayagarh,Nuapada,Puri,Rayagada,Sambalpur,Subarnapur,Sundargarh",
 "Punjab":"Amritsar,Barnala,Bathinda,Faridkot,Fatehgarh Sahib,Fazilka,Ferozepur,Gurdaspur,Hoshiarpur,Jalandhar,Kapurthala,Ludhiana,Malerkotla,Mansa,Moga,Pathankot,Patiala,Rupnagar,Sahibzada Ajit Singh Nagar (Mohali),Sangrur,Shahid Bhagat Singh Nagar,Sri Muktsar Sahib,Tarn Taran",
 "Rajasthan":"Ajmer,Alwar,Balotra,Banswara,Baran,Barmer,Beawar,Bharatpur,Bhilwara,Bikaner,Bundi,Chittorgarh,Churu,Dausa,Deeg,Dholpur,Didwana-Kuchaman,Dungarpur,Hanumangarh,Jaipur,Jaisalmer,Jalore,Jhalawar,Jhunjhunu,Jodhpur,Karauli,Khairthal-Tijara,Kota,Kotputli-Behror,Nagaur,Pali,Phalodi,Pratapgarh,Rajsamand,Salumbar,Sawai Madhopur,Sikar,Sirohi,Sri Ganganagar,Tonk,Udaipur",
 "Sikkim":"Gangtok,Gyalshing,Mangan,Namchi,Pakyong,Soreng",
 "Tamil Nadu":"Ariyalur,Chengalpattu,Chennai,Coimbatore,Cuddalore,Dharmapuri,Dindigul,Erode,Kallakurichi,Kanchipuram,Kanyakumari,Karur,Krishnagiri,Madurai,Mayiladuthurai,Nagapattinam,Namakkal,Nilgiris,Perambalur,Pudukkottai,Ramanathapuram,Ranipet,Salem,Sivaganga,Tenkasi,Thanjavur,Theni,Thoothukudi,Tiruchirappalli,Tirunelveli,Tirupathur,Tiruppur,Tiruvallur,Tiruvannamalai,Tiruvarur,Vellore,Viluppuram,Virudhunagar",
 "Telangana":"Adilabad,Bhadradri Kothagudem,Hanumakonda,Hyderabad,Jagtial,Jangaon,Jayashankar Bhupalpally,Jogulamba Gadwal,Kamareddy,Karimnagar,Khammam,Kumuram Bheem Asifabad,Mahabubabad,Mahabubnagar,Mancherial,Medak,Medchal-Malkajgiri,Mulugu,Nagarkurnool,Nalgonda,Narayanpet,Nirmal,Nizamabad,Peddapalli,Rajanna Sircilla,Rangareddy,Sangareddy,Siddipet,Suryapet,Vikarabad,Wanaparthy,Warangal,Yadadri Bhuvanagiri",
 "Tripura":"Dhalai,Gomati,Khowai,North Tripura,Sepahijala,South Tripura,Unakoti,West Tripura",
 "Uttar Pradesh":"Agra,Aligarh,Ambedkar Nagar,Amethi,Amroha,Auraiya,Ayodhya,Azamgarh,Baghpat,Bahraich,Ballia,Balrampur,Banda,Barabanki,Bareilly,Basti,Bhadohi,Bijnor,Budaun,Bulandshahr,Chandauli,Chitrakoot,Deoria,Etah,Etawah,Farrukhabad,Fatehpur,Firozabad,Gautam Buddha Nagar,Ghaziabad,Ghazipur,Gonda,Gorakhpur,Hamirpur,Hapur,Hardoi,Hathras,Jalaun,Jaunpur,Jhansi,Kannauj,Kanpur Dehat,Kanpur Nagar,Kasganj,Kaushambi,Kushinagar,Lakhimpur Kheri,Lalitpur,Lucknow,Maharajganj,Mahoba,Mainpuri,Mathura,Mau,Meerut,Mirzapur,Moradabad,Muzaffarnagar,Pilibhit,Pratapgarh,Prayagraj,Raebareli,Rampur,Saharanpur,Sambhal,Sant Kabir Nagar,Shahjahanpur,Shamli,Shravasti,Siddharthnagar,Sitapur,Sonbhadra,Sultanpur,Unnao,Varanasi",
 "Uttarakhand":"Almora,Bageshwar,Chamoli,Champawat,Dehradun,Haridwar,Nainital,Pauri Garhwal,Pithoragarh,Rudraprayag,Tehri Garhwal,Udham Singh Nagar,Uttarkashi",
 "West Bengal":"Alipurduar,Bankura,Birbhum,Cooch Behar,Dakshin Dinajpur,Darjeeling,Hooghly,Howrah,Jalpaiguri,Jhargram,Kalimpong,Kolkata,Malda,Murshidabad,Nadia,North 24 Parganas,Paschim Bardhaman,Paschim Medinipur,Purba Bardhaman,Purba Medinipur,Purulia,South 24 Parganas,Uttar Dinajpur",
 "Andaman and Nicobar Islands":"Nicobar,North and Middle Andaman,South Andaman",
 "Chandigarh":"Chandigarh",
 "Dadra and Nagar Haveli and Daman and Diu":"Dadra and Nagar Haveli,Daman,Diu",
 "Delhi":"Central Delhi,East Delhi,New Delhi,North Delhi,North East Delhi,North West Delhi,Shahdara,South Delhi,South East Delhi,South West Delhi,West Delhi",
 "Jammu and Kashmir":"Anantnag,Bandipora,Baramulla,Budgam,Doda,Ganderbal,Jammu,Kathua,Kishtwar,Kulgam,Kupwara,Poonch,Pulwama,Rajouri,Ramban,Reasi,Samba,Shopian,Srinagar,Udhampur",
 "Ladakh":"Kargil,Leh",
 "Lakshadweep":"Lakshadweep",
 "Puducherry":"Karaikal,Mahe,Puducherry,Yanam"
};
const jState = $('jState'), jDist = $('jDist');
Object.keys(DISTRICTS).forEach(st => jState.add(new Option(st, st)));
jState.addEventListener('change', () => {
  jDist.length = 0; $('jDistOtherWrap').style.display = 'none'; $('jDistOther').value = '';
  if(!jState.value){ jDist.add(new Option('पहले राज्य चुनें','')); jDist.disabled = true; return; }
  jDist.add(new Option('ज़िला चुनें',''));
  DISTRICTS[jState.value].split(',').sort((a,b)=>a.localeCompare(b)).forEach(d => jDist.add(new Option(d,d)));
  jDist.add(new Option('अन्य (मेरा ज़िला सूची में नहीं है)', OTHER));
  jDist.disabled = false;
});
jDist.addEventListener('change', () => { $('jDistOtherWrap').style.display = jDist.value === OTHER ? 'block' : 'none'; });

$('jWaSame').addEventListener('change', e => {
  if(e.target.checked){ $('jWa').value = $('jMobile').value; $('jWa').readOnly = true; } else { $('jWa').readOnly = false; }
});
$('jMobile').addEventListener('input', () => { if($('jWaSame').checked) $('jWa').value = $('jMobile').value; });
function jGenderNote(){ $('jGenderNote').style.display = $('jProfile').value.startsWith('Tele Sales') ? 'block' : 'none'; }
$('jProfile').addEventListener('change', jGenderNote);

/* आधार नंबर जाँच (Verhoeff) */
const VD=[[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const VP=[[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
function verhoeff(num){ let c=0; num.split('').reverse().forEach((d,i)=>{ c=VD[c][VP[i%8][+d]]; }); return c===0; }

function validateJob(){
  const f = $('jobForm'), errs = [];
  f.querySelectorAll('.bad').forEach(e => e.classList.remove('bad'));
  f.querySelectorAll('[required]').forEach(el => { if(el.offsetParent !== null && !el.value.trim()) errs.push(fail(el,'सभी * वाले खाने भरें।')); });
  if(!/^\S+@\S+\.\S+$/.test($('jEmail').value.trim())) errs.push(fail($('jEmail'),'सही ईमेल आईडी लिखें।'));
  if(!/^[6-9]\d{9}$/.test($('jMobile').value)) errs.push(fail($('jMobile'),'सही 10 अंकों का मोबाइल नंबर लिखें।'));
  if(!/^[6-9]\d{9}$/.test($('jWa').value)) errs.push(fail($('jWa'),'सही 10 अंकों का WhatsApp नंबर लिखें।'));
  if(!/^\d{6}$/.test($('jPin').value)) errs.push(fail($('jPin'),'6 अंकों का पिन कोड लिखें।'));
  if(jDist.value === OTHER && !$('jDistOther').value.trim()) errs.push(fail($('jDistOther'),'अपने ज़िले का नाम लिखें।'));
  $('jPan').value = $('jPan').value.toUpperCase().trim();
  if(!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test($('jPan').value)) errs.push(fail($('jPan'),'पैन नंबर सही लिखें (जैसे ABCDE1234F)।'));
  const aad = $('jAadhaar').value.replace(/\s/g,''); $('jAadhaar').value = aad;
  if(!/^[2-9]\d{11}$/.test(aad) || !verhoeff(aad)) errs.push(fail($('jAadhaar'),'आधार नंबर सही 12 अंकों का लिखें।'));
  if($('jProfile').value.startsWith('Tele Sales') && $('jGender').value && $('jGender').value !== 'महिला') errs.push(fail($('jGender'),'टेली सेल्स का पद केवल महिला उम्मीदवारों के लिए है।'));
  [['job_pan','पैन कार्ड'],['job_aadhaar_front','आधार (आगे)'],['job_aadhaar_back','आधार (पीछे)'],['job_selfie','सेल्फी'],['job_education','शिक्षा प्रमाणपत्र'],['job_resume','रिज़्यूमे']].forEach(([k,n]) => {
    if(!files[k]){ document.querySelector('[data-key='+k+']').classList.add('bad'); errs.push(n+' अपलोड करें।'); }
  });
  if(!$('jAgree').checked) errs.push('घोषणा पर सहमति (✔) दें।');
  return [...new Set(errs)];
}

$('jobForm').addEventListener('submit', async e => {
  e.preventDefault();
  const errs = validateJob(), box = $('jobErr');
  if(errs.length){
    box.style.display='block'; box.textContent = errs.join(' ');
    const first = document.querySelector('#jobForm .bad'); if(first) first.scrollIntoView({behavior:'smooth',block:'center'});
    return;
  }
  box.style.display='none';
  const id = 'JB' + Date.now().toString().slice(-9);
  const fd = new FormData($('jobForm'));
  fd.set('application_id', id); fd.set('submitted_at', new Date().toISOString());
  fd.set('documents', Object.entries(files).filter(([k]) => k.startsWith('job_')).map(([k,f]) => k+': '+f.name).join(', '));
  let note = '';
  const btn = e.target.querySelector('button[type=submit]');
  if(CONFIG.JOB_API_ENDPOINT){
    btn.disabled = true; btn.textContent = 'जमा हो रहा है…';
    try{
      const r = await fetch(CONFIG.JOB_API_ENDPOINT, {method:'POST', body:fd});
      if(!r.ok) throw new Error(r.status);
    }catch(err){
      alert('आवेदन जमा नहीं हो सका। इंटरनेट जाँचकर दोबारा कोशिश करें।');
      btn.disabled = false; btn.textContent = 'नौकरी के लिए आवेदन जमा करें'; return;
    }
  } else { note = ' (डेमो मोड: सर्वर जुड़ा नहीं है, डेटा सेव नहीं हुआ)'; }
  $('jobForm').style.display = 'none';
  $('jobDoneId').textContent = id;
  $('jobDoneMsg').textContent = 'हमारी टीम आपके प्रोफाइल की जाँच करके आपसे संपर्क करेगी। इस क्रमांक को संभाल कर रखें।' + note;
  $('jobDone').style.display = 'block'; $('jobDone').focus();
  $('jobDone').scrollIntoView({behavior:'smooth',block:'center'});
});
