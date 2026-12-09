// AiSensy website tracking (WhatsApp marketing: knows which visitors came
// from AiSensy campaigns). A file of the site, not an inline script, so the
// Content-Security-Policy (script-src 'self') lets it run; the AiSensy
// addresses it uses are allowed in apps/server/src/server.js.
window.AisensyConfig = { baseUrl: 'https://backend.aisensy.com' };
!function(a,i,s,e){a.Aisensy=a.Aisensy||{q:[],init:function(){this.q.push(['init'].concat([].slice.call(arguments)))},track:function(){this.q.push(['track'].concat([].slice.call(arguments)))}};
var d=i.createElement(s);d.async=1;d.src=e;var f=i.getElementsByTagName(s)[0];f.parentNode.insertBefore(d,f);
}(window,document,'script','https://d1fviw7lxswn81.cloudfront.net/system/aisensy.min.js');
Aisensy.init('SIG-FC9fmZZULC');
