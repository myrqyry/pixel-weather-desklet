#!/usr/bin/env node
/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 myrqyry
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const sprites = require("../sprites");
function fixture() {
    let id = 0, timers = new Map(), requests = [];
    const actor = () => ({set_content(){}, set_size(){}, invalidate(){}, connect(){return 1;}, disconnect(){this.disconnected=true;}, destroy(){this.destroyed=true;}});
    function Cancel(){this.cancelled=false;this.cancel=()=>{this.cancelled=true;};}
    const imports = {ui:{desklet:{Desklet:function(){}},settings:{},deskletManager:{deskletMeta:{"pixel-weather@myrqyry":{path:root}}}},searchPath:[root],sprites,dither:require("../dither"),gi:{
        St:{},Clutter:{Actor:function(){return actor();},Canvas:function(){return actor();}},GLib:{PRIORITY_DEFAULT:0},Gio:{Cancellable:Cancel},Pango:{},Soup:{Message:{new:(_method,url)=>({url,get_status:()=>200})}}
    },mainloop:{timeout_add(ms,cb){timers.set(++id,{ms,cb});return id;},timeout_add_seconds(s,cb){return this.timeout_add(s*1000,cb);},source_remove(n){timers.delete(n);}},byteArray:{toString:x=>x},cairo:{}};
    const ctx = vm.createContext({imports,global:{ui_scale:1,logError(){}},console});
    vm.runInContext(fs.readFileSync(path.join(root,"desklet.js"),"utf8")+"\nthis.api={PixelWeatherDesklet,PixelSprite,layoutPlan,BayerBackground};",ctx);
    const d=Object.create(ctx.api.PixelWeatherDesklet.prototype);
    const label=()=>({text:"old",set_text(v){this.text=v;}});
    const card=()=>({day:label(),temps:label(),low:label(),desc:label(),sprite:{setAnimation(v){this.name=v;}},card:{style:"highlight",set_style_class_name(v){this.style=v;}}});
    Object.assign(d,{root:{},summaryLabel:label(),tempLabel:label(),stats:Object.fromEntries(["humidity","pressure","wind","feels"].map(k=>[k,{value:label()}])),forecastCards:Array.from({length:5},card),mainSprite:{setAnimation(v){this.name=v;}},_requestSerial:0,_session:{send_and_read_async(message,priority,cancel,cb){requests.push({message,cancel,cb});},send_and_read_finish(result){return {get_data:()=>JSON.stringify(result)};},abort(){this.aborted=true;}},latitude:0,longitude:0,temperatureUnit:"fahrenheit",windSpeedUnit:"mph"});
    return {d,ctx,timers,requests,label,imports};
}
const payload=()=>({current:{weather_code:0,is_day:1,temperature_2m:null,relative_humidity_2m:null,pressure_msl:null,wind_speed_10m:null,apparent_temperature:null},daily:{time:["2026-12-10"],weather_code:[95],temperature_2m_max:[null],temperature_2m_min:[null]}});
test("missing weather fields never invent zero and short forecasts clear highlighting",()=>{const {d}=fixture();d._applyWeather(payload());assert.equal(d.tempLabel.text,"—");assert.equal(d.stats.humidity.value.text,"—");assert.equal(d.forecastCards[0].temps.text,"—");assert.equal(d.forecastCards[0].low.text,"—");assert.equal(d.forecastCards[1].card.style,"pixel-weather-dashboard-forecast-card");assert.equal(d._windDirection(null),"—");assert.equal(d._windDirection(-45),"NW");});
test("malformed daily arrays do not mutate current weather",()=>{const {d}=fixture();let p=payload();delete p.daily.weather_code;assert.throws(()=>d._applyWeather(p));assert.equal(d.summaryLabel.text,"old");});
test("zero coordinates valid; invalidation cancels stale response and clears cards",()=>{const {d,requests}=fixture();d._refreshWeather();assert.equal(requests.length,1);const old=requests[0];d.latitude=91;d._refreshWeather();assert.equal(requests.length,1);assert.equal(old.cancel.cancelled,true);old.cb(d._session,payload());assert.equal(d.summaryLabel.text,"Invalid coordinates");assert.equal(d.forecastCards[0].day.text,"");});
test("unrelated settings do not restart sprite or request; coordinate edits debounce",()=>{const {d,timers}=fixture();let appearance=0,clock=0,refresh=0;d._applyAppearance=()=>appearance++;d._updateClock=()=>clock++;d._refreshWeather=()=>refresh++;d._onSettingsChanged("use-24h");assert.deepEqual([appearance,clock,refresh],[0,1,0]);d._onSettingsChanged("latitude");d._onSettingsChanged("longitude");assert.equal(refresh,0);assert.equal(timers.size,1);assert.equal([...timers.values()][0].ms,600);[...timers.values()][0].cb();assert.equal(refresh,1);});
test("sprite built-in speed, unchanged configure, destruction and import path",()=>{const {ctx,timers,imports}=fixture();const sprite=new ctx.api.PixelSprite("cloudy",7,true,0,false);assert.equal([...timers.values()][0].ms,sprites.ANIMATIONS.cloudy.interval);const initial=sprite.timeout;sprite.configure(7,true,0,false);assert.equal(sprite.timeout,initial);const canvas=sprite.canvas;sprite.destroy();assert.equal(timers.size,0);assert.equal(canvas.disconnected,true);assert.equal(imports.searchPath.length,1);});
test("12-hour suffix follows seconds",()=>{const {d,label}=fixture();d.dayLabel=label();d.dateLabel=label();d.timeLabel=label();d.minutesLabel=label();d.secondsLabel=label();d.use24h=false;d.showSeconds=true;d._updateClock();assert.match(d.timeLabel.text,/^\d\d:\d\d$/);assert.match(d.secondsLabel.text,/^\d\d [AP]M$/);});

test("reload/removal cancels network and timers, finalizes settings once",()=>{
    const {d,requests,timers}=fixture();
    let finalizes=0, destroys=0;
    d.settings={finalize(){finalizes++;}};
    d.mainSprite.destroy=()=>destroys++;
    d._forecastSprites=[{destroy(){destroys++;}}];
    d._clockTimer=1;d._weatherTimer=2;d._debounceTimer=3;
    for(let i=1;i<=3;i++) timers.set(i,{});
    // Start a request, then arm another coordinate edit.
    d._debounceTimer=null;timers.delete(3);d._refreshWeather();
    const req=requests[0],session=d._session;
    d.on_desklet_reloaded();
    d.on_desklet_removed();
    assert.equal(req.cancel.cancelled,true);
    assert.equal(session.aborted,true);
    assert.equal(finalizes,1);assert.equal(destroys,2);
    assert.equal(timers.size,0);
    req.cb(session,payload());
    assert.equal(d.summaryLabel.text,"old");
    d._refreshWeather();assert.equal(requests.length,1);
});
test("font chooser sizes scale with body/clock ratio, absent size uses fallback",()=>{
    const {d,imports}=fixture();
    imports.gi.Pango.SCALE=1024;
    imports.gi.Pango.Style={ITALIC:1,OBLIQUE:2};
    imports.gi.Pango.font_description_from_string=(s)=>({
        get_family:()=>s.replace(/ \d+$/,""),
        get_size:()=>Number(s.match(/(\d+)$/)?.[1]||0)*1024,
        get_style:()=>0,get_weight:()=>400
    });
    assert.match(d._fontCss("Ubuntu 26","Ubuntu 13",10/13),/font-size: 20px/);
    assert.match(d._fontCss("Ubuntu","Ubuntu 28"),/font-size: 28px/);
});
test("appearance updates every forecast card with the desklet receiver",()=>{
    const {d}=fixture();
    d._fontCss=(_raw,_fallback,ratio=1)=>"font-size: "+Math.round(13*ratio)+"px;";
    const style=()=>({set_style(v){this.style=v;}});
    for(const key of ["root","dayLabel","dateLabel","timeLabel","minutesLabel","secondsLabel","summaryLabel","tempLabel"])d[key]=style();
    for(const stat of Object.values(d.stats)){stat.label=style();stat.value=style();}
    for(const card of d.forecastCards){card.day=style();card.temps=style();card.low=style();card.desc=style();}
    d.mainSprite.configure=()=>{};
    d._applyAppearance();
    assert.equal(d.forecastCards[4].desc.style,"font-size: 10px;");
});
test("responsive layout retains the chosen main sprite and equal forecast columns",()=>{
    const {ctx}=fixture();
    const plan=ctx.api.layoutPlan;
    const wide=plan(400,9,125,120,124);
    assert.equal(wide.split,true);
    assert.equal(wide.headerSplit,true);
    assert.equal(wide.mainScale,9);
    assert.equal(wide.forecastWidth*5+24<=400,true);
    const narrow=plan(320,12,240,180,170);
    assert.equal(narrow.split,false);
    assert.equal(narrow.headerSplit,false);
    assert.equal(narrow.mainScale,12);
    assert.equal(narrow.forecastScale,2);
    assert.equal(plan(640,7,175,150,150).forecastScale,4);
});
test("forecast separates highs and lows without variable slash wrapping",()=>{
    const {d,label}=fixture();
    d.forecastCards.forEach(card=>card.low=label());
    const p=payload();
    p.daily.temperature_2m_max=[82];
    p.daily.temperature_2m_min=[62];
    d._applyWeather(p);
    assert.equal(d.forecastCards[0].temps.text,"82°");
    assert.equal(d.forecastCards[0].low.text,"62°");
    assert.equal(d.forecastCards[1].low.text,"");
});
test("background owns one timer, freezes, pauses unmapped and releases its canvas",()=>{
    const {ctx,timers,imports}=fixture();
    let clock=0, contents=null, next=0;
    imports.gi.GLib.get_monotonic_time=()=>clock;
    const signals=new Map();
    const layer={mapped:true,width:426,height:596,
        get_content:()=>contents,set_content:v=>{contents=v;},
        connect(name,cb){signals.set(++next,{name,cb});return next;},
        disconnect(id){signals.delete(id);}
    };
    const bg=new ctx.api.BayerBackground(layer);
    bg.configure("aurora",45,4,30);
    assert.equal(contents,bg.canvas);
    assert.equal(timers.size,1);
    const timer=bg.timeout;
    bg.configure("tide",60,5,50);
    assert.equal(bg.timeout,timer);
    clock=125000;
    timers.get(timer).cb();
    assert.ok(bg.phase>0);
    bg.configure("tide",60,5,0);
    assert.equal(timers.size,0);
    assert.equal(contents,bg.canvas);
    bg.configure("plasma",60,5,50);
    layer.mapped=false;
    [...signals.values()].find(s=>s.name==="notify::mapped").cb();
    assert.equal(timers.size,0);
    layer.mapped=true;
    [...signals.values()].find(s=>s.name==="notify::mapped").cb();
    assert.equal(timers.size,1);
    bg.configure("off",60,5,50);
    assert.equal(timers.size,0);
    assert.equal(contents,null);
    bg.configure("aurora",45,4,30);
    const canvas=bg.canvas;
    bg.destroy();
    bg.destroy();
    assert.equal(timers.size,0);
    assert.equal(signals.size,0);
    assert.equal(contents,null);
    assert.equal(canvas.disconnected,true);
});
test("background-only settings do not reconfigure fonts or fetch weather",()=>{
    const {d}=fixture();
    let applied=0;
    d._applyBackground=()=>applied++;
    d._applyAppearance=()=>assert.fail("appearance changed");
    d._refreshWeather=()=>assert.fail("weather fetched");
    for(const key of ["background-mode","background-speed","background-cell-size","background-strength"])
        d._onSettingsChanged(key);
    assert.equal(applied,4);
});

test("stacked clock separates hours and minutes without colon, preserving period and seconds",()=>{
    const {d,label}=fixture();
    for(const key of ["dayLabel","dateLabel","timeLabel","minutesLabel","secondsLabel"])d[key]=label();
    const now=new Date(2026,11,10,0,7,9);
    d.stackMinutes=true;d.use24h=false;d.showSeconds=true;
    d._updateClock(now);
    assert.equal(d.timeLabel.text,"12");
    assert.equal(d.minutesLabel.text,"07");
    assert.equal(d.minutesLabel.visible,true);
    assert.equal(d.secondsLabel.text,"09 AM");
    d.showSeconds=false;d._updateClock(now);
    assert.equal(d.secondsLabel.text,"AM");
    assert.equal(d.secondsLabel.visible,true);
    d.use24h=true;d._updateClock(now);
    assert.equal(d.timeLabel.text,"00");
    assert.equal(d.minutesLabel.text,"07");
    assert.equal(d.secondsLabel.visible,false);
    d.stackMinutes=false;d.use24h=false;d._updateClock(now);
    assert.equal(d.timeLabel.text,"12:07 AM");
    assert.equal(d.minutesLabel.visible,false);
    assert.equal(d.secondsLabel.visible,false);
});
test("stacked clock settings update only the clock",()=>{
    const {d}=fixture();
    let updates=0;
    d._updateClock=()=>updates++;
    d._applyAppearance=()=>assert.fail("appearance restarted");
    d._refreshWeather=()=>assert.fail("weather requested");
    d._onSettingsChanged("stack-minutes");
    assert.equal(updates,1);
});
