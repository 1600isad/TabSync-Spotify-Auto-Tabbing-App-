// Browsers slow page timers to about once a minute in background tabs.
// Worker timers aren't slowed, so TabSync still notices new songs while you read a tab.
let timer;
onmessage = ({ data: ms }) => {
  clearTimeout(timer);
  timer = setTimeout(() => postMessage("tick"), ms);
};
