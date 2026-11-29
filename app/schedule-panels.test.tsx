import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe,expect,it} from "vitest";
import {AllowedScheduleSummary} from "./device-schedule-fields";
import {formatDeviceAllowedSchedule,formatTvAllowedSchedule} from "../lib/device-schedule";

describe("AllowedScheduleSummary UI rendering",()=>{
 it("renders Switch schedule windows as non-breaking chips in Simplified Chinese",()=>{
  const summary=formatDeviceAllowedSchedule({
   active:true,
   schedule_enabled:true,
   schedules:[
    {end:"19:50",days:[6,7],start:"09:00",enabled:true},
    {end:"19:40",days:[5],start:"18:00",enabled:true},
   ],
  });
  const html=renderToStaticMarkup(<AllowedScheduleSummary summary={summary} deviceName="Switch" className="reward-schedule-row"/>);
  expect(html).toContain('class="reward-schedule-row"');
  expect(html).toContain('class="reward-schedule-device">Switch</span>');
  expect(html).toContain('class="wallet-schedule-label">允许时段：</span>');
  expect(html).toContain('class="schedule-window-chip">周五 18:00-19:40</span>');
  expect(html).toContain('class="schedule-window-sep" aria-hidden="true">·</span>');
  expect(html).toContain('class="schedule-window-chip">周六、周日 09:00-19:50</span>');
 });

 it("renders TV schedule windows and manual_block state cleanly",()=>{
  const tvSummary=formatTvAllowedSchedule({
   config:{
    manual_block:false,
    schedules:[
     {days:[1,2,3,4,5],start:"18:00",end:"20:00",enabled:true},
     {days:[6,7],start:"08:00",end:"20:20",enabled:true},
    ],
   },
  });
  const html=renderToStaticMarkup(<AllowedScheduleSummary summary={tvSummary}/>);
  expect(html).toContain('class="wallet-schedule-summary"');
  expect(html).toContain("周一至周五 18:00-20:00");
  expect(html).toContain("周六、周日 08:00-20:20");

  const paused=formatTvAllowedSchedule({
   config:{manual_block:true,schedules:[{days:[6,7],start:"08:00",end:"20:20",enabled:true}]},
  });
  const pausedHtml=renderToStaticMarkup(<AllowedScheduleSummary summary={paused}/>);
  expect(pausedHtml).toContain("家长已暂停观看");
 });

 it("renders unrestricted state cleanly for devices without schedule_enabled",()=>{
  const unrestricted=formatDeviceAllowedSchedule({active:true,schedule_enabled:false,schedules:[]});
  const html=renderToStaticMarkup(<AllowedScheduleSummary summary={unrestricted}/>);
  expect(html).toContain("允许时段：");
  expect(html).toContain("不限时段（全天可用）");
 });
});
