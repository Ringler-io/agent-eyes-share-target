(function () {
  'use strict';

  /* ======================================================================
     Helpers
     ====================================================================== */
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };

  var K = {
    last: 'eatup.v1.lastMeal',
    likes: 'eatup.v1.likes',
    restrictions: 'eatup.v1.restrictions',
    pantry: 'eatup.v1.pantry'
  };

  function load(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (raw == null) return fallback;
      var v = JSON.parse(raw);
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }

  var toastEl = $('#toast');
  var toastTimer = null;
  function toast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('is-on'); }, 2400);
  }

  function sanitizeList(v) {
    if (!Array.isArray(v)) return [];
    var out = [];
    v.forEach(function (x) {
      if (typeof x !== 'string') return;
      var t = x.replace(/\s+/g, ' ').trim().slice(0, 40);
      if (t && !out.some(function (y) { return y.toLowerCase() === t.toLowerCase(); })) out.push(t);
    });
    return out.slice(0, 40);
  }
  function addTo(list, value) {
    var t = String(value || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!t) return false;
    if (list.some(function (y) { return y.toLowerCase() === t.toLowerCase(); })) return false;
    if (list.length >= 40) return false;
    list.push(t);
    return true;
  }

  /* ======================================================================
     1. Next-meal countdown (2 hours since last meal)
     ====================================================================== */
  var INTERVAL = 2 * 60 * 60 * 1000;
  var WARN = 30 * 60 * 1000;

  var lastMealAt = Number(load(K.last, 0)) || 0;

  var timerCard = $('#timer');
  var digitsEl = $('#timer-digits');
  var statusEl = $('#timer-status');
  var lastEl = $('#timer-last');
  var banner = $('#meal-banner');
  var bannerText = $('#meal-banner-text');
  var ateBtn = $('#ate-btn');
  var bannerBtn = $('#meal-banner-btn');

  var timeFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Denver', hour: 'numeric', minute: '2-digit'
  });

  function fmtClock(ms) {
    var total = Math.max(0, Math.floor(ms / 1000));
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    return h + ':' + pad(m) + ':' + pad(s);
  }

  function renderTimer() {
    var now = Date.now();
    if (!lastMealAt) {
      timerCard.dataset.tone = 'idle';
      digitsEl.textContent = '2:00:00';
      statusEl.textContent = 'Tap “I just ate” when you finish your next meal and the 2-hour clock starts.';
      lastEl.hidden = true;
      banner.hidden = true;
      return;
    }
    var due = lastMealAt + INTERVAL;
    var rem = due - now;
    lastEl.hidden = false;
    lastEl.textContent = 'Last meal ' + timeFmt.format(new Date(lastMealAt)) + ' · next one due ' + timeFmt.format(new Date(due));

    if (rem > WARN) {
      timerCard.dataset.tone = 'ok';
      digitsEl.textContent = fmtClock(rem);
      statusEl.textContent = 'You’re fueled. Next meal when the clock hits zero.';
      banner.hidden = true;
    } else if (rem > 0) {
      var mins = Math.max(1, Math.ceil(rem / 60000));
      timerCard.dataset.tone = 'warn';
      digitsEl.textContent = fmtClock(rem);
      statusEl.textContent = 'Almost time — start thinking about what’s next.';
      banner.hidden = false;
      banner.dataset.tone = 'warn';
      bannerText.textContent = 'You need to eat in ' + mins + (mins === 1 ? ' minute' : ' minutes');
    } else {
      var over = -rem;
      var overMin = Math.floor(over / 60000);
      timerCard.dataset.tone = 'late';
      digitsEl.textContent = '+' + fmtClock(over);
      statusEl.textContent = 'You’re past your 2-hour mark. Eat now.';
      banner.hidden = false;
      banner.dataset.tone = 'late';
      bannerText.textContent = overMin < 1
        ? 'You need to eat now'
        : 'You need to eat now — ' + overMin + (overMin === 1 ? ' minute' : ' minutes') + ' past your 2-hour mark';
    }
  }

  function onAte() {
    lastMealAt = Date.now();
    save(K.last, lastMealAt);
    renderTimer();
    toast('Clock reset — next meal in 2 hours.');
  }
  ateBtn.addEventListener('click', onAte);
  if (bannerBtn) bannerBtn.addEventListener('click', onAte);
  renderTimer();
  setInterval(renderTimer, 1000);

  /* ======================================================================
     2. Profile — likes & restrictions (saved on this device)
     ====================================================================== */
  var profile = {
    likes: sanitizeList(load(K.likes, [])),
    restrictions: sanitizeList(load(K.restrictions, []))
  };

  var LIKES_SUGGEST = ['Chicken', 'Rice', 'Eggs', 'Pasta', 'Tacos', 'Burritos', 'Peanut butter', 'Bananas', 'Yogurt', 'Salmon', 'Steak', 'Sandwiches', 'Smoothies', 'Oatmeal', 'Pizza', 'Stir-fry'];
  var RESTR_SUGGEST = ['Vegetarian', 'Vegan', 'Gluten-free', 'Dairy-free', 'Nut allergy', 'Halal', 'No pork', 'No beef', 'No shellfish'];

  var likesList = $('#likes-list');
  var restrList = $('#restr-list');
  var likesQuick = $('#likes-quick');
  var restrQuick = $('#restr-quick');
  var likesEmpty = $('#likes-empty');
  var restrEmpty = $('#restr-empty');

  function renderChips(ul, list, onRemove) {
    ul.innerHTML = '';
    list.forEach(function (item, idx) {
      var li = document.createElement('li');
      li.className = 'chip';
      var span = document.createElement('span');
      span.textContent = item;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('aria-label', 'Remove ' + item);
      btn.textContent = '×';
      btn.addEventListener('click', function () { onRemove(idx); });
      li.appendChild(span);
      li.appendChild(btn);
      ul.appendChild(li);
    });
  }

  function renderQuickAdds(container, list, suggestions, onAdd) {
    container.innerHTML = '';
    suggestions.forEach(function (s) {
      if (list.some(function (y) { return y.toLowerCase() === s.toLowerCase(); })) return;
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'quick-add';
      b.textContent = '+ ' + s;
      b.addEventListener('click', function () {
        if (addTo(list, s)) onAdd();
      });
      container.appendChild(b);
    });
  }

  function renderProfile() {
    renderChips(likesList, profile.likes, function (i) { profile.likes.splice(i, 1); profileChanged(); });
    renderChips(restrList, profile.restrictions, function (i) { profile.restrictions.splice(i, 1); profileChanged(); });
    renderQuickAdds(likesQuick, profile.likes, LIKES_SUGGEST, profileChanged);
    renderQuickAdds(restrQuick, profile.restrictions, RESTR_SUGGEST, profileChanged);
    likesEmpty.hidden = profile.likes.length > 0;
    restrEmpty.hidden = profile.restrictions.length > 0;
  }

  function profileChanged() {
    save(K.likes, profile.likes);
    save(K.restrictions, profile.restrictions);
    renderProfile();
    if (spot) renderNearby();
  }

  $('#likes-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var input = $('#likes-input');
    if (addTo(profile.likes, input.value)) {
      input.value = '';
      profileChanged();
      toast('Added to your likes');
    } else if (input.value.trim()) {
      toast('That’s already on your list');
    }
  });

  $('#restr-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var input = $('#restr-input');
    if (addTo(profile.restrictions, input.value)) {
      input.value = '';
      profileChanged();
      toast('Restriction added');
    } else if (input.value.trim()) {
      toast('That’s already on your list');
    }
  });

  /* ======================================================================
     3. Pantry typed list (saved on this device)
     ====================================================================== */
  var pantry = sanitizeList(load(K.pantry, []));
  var PANTRY_SUGGEST = ['Eggs', 'Rice', 'Bread', 'Tortillas', 'Chicken', 'Ground beef', 'Canned tuna', 'Black beans', 'Peanut butter', 'Milk', 'Greek yogurt', 'Cheese', 'Pasta', 'Oats', 'Bananas', 'Apples', 'Frozen veggies', 'Spinach', 'Avocado', 'Potatoes', 'Cottage cheese', 'Protein powder', 'Cereal', 'Salsa'];

  var pantryList = $('#pantry-list');
  var pantryQuick = $('#pantry-quick');
  var pantryEmpty = $('#pantry-empty');
  var pantrySummary = $('#pantry-summary');

  function renderPantry() {
    renderChips(pantryList, pantry, function (i) { pantry.splice(i, 1); pantryChanged(); });
    renderQuickAdds(pantryQuick, pantry, PANTRY_SUGGEST, pantryChanged);
    pantryEmpty.hidden = pantry.length > 0;
    if (!pantry.length) {
      pantrySummary.hidden = true;
    } else {
      var a = analyzeHome();
      pantrySummary.hidden = false;
      pantrySummary.dataset.tone = a.enough ? 'yes' : 'no';
      pantrySummary.textContent = a.enough
        ? '✓ Enough for a meal at home right now.'
        : 'Not quite a full meal yet — add ' + a.missing.join(' and ') + '.';
    }
  }

  function pantryChanged() {
    save(K.pantry, pantry);
    renderPantry();
    if (!eatResults.hidden) renderHomeCard();
  }

  $('#pantry-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var input = $('#pantry-input');
    if (addTo(pantry, input.value)) {
      input.value = '';
      pantryChanged();
      toast('Added to your pantry');
    } else if (input.value.trim()) {
      toast('That’s already on the list');
    }
  });

  /* ======================================================================
     4. Food brain — simple meal ideas from the pantry list
     ====================================================================== */
  var GROUPS = {
    protein: ['egg', 'chicken', 'beef', 'steak', 'turkey', 'pork', 'tuna', 'salmon', 'fish', 'shrimp', 'tofu', 'tempeh', 'beans', 'bean', 'lentils', 'lentil', 'chickpea', 'yogurt', 'yoghurt', 'cottage cheese', 'milk', 'protein powder', 'protein shake', 'whey', 'deli', 'ham', 'sausage', 'bacon', 'cheese', 'mince', 'ground', 'rotisserie'],
    carb: ['rice', 'pasta', 'bread', 'tortilla', 'wrap', 'oats', 'oatmeal', 'potato', 'quinoa', 'cereal', 'cracker', 'noodle', 'bagel', 'couscous', 'bun', 'roll', 'granola', 'spaghetti', 'macaroni', 'ramen', 'pita'],
    produce: ['banana', 'apple', 'orange', 'berr', 'strawberr', 'blueberr', 'grape', 'mango', 'avocado', 'spinach', 'kale', 'lettuce', 'salad', 'tomato', 'cucumber', 'broccoli', 'carrot', 'carrot', 'pepper', 'onion', 'frozen veg', 'veggie', 'vegetable', 'veg', 'peach', 'pear', 'melon', 'pineapple', 'lemon', 'fruit', 'mushroom', 'zucchini', 'cabbage', 'corn', 'peas', 'green bean']
  };

  function itemMatches(item, words) {
    var s = String(item).toLowerCase();
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (w === 'egg' && /eggplant/.test(s)) continue;
      var re = new RegExp('(^|[^a-z])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      if (re.test(s)) return true;
    }
    return false;
  }

  function findItem(items, words, used) {
    for (var i = 0; i < items.length; i++) {
      if (used && used[items[i]]) continue;
      if (itemMatches(items[i], words)) return items[i];
    }
    return null;
  }

  var MEAT = ['chicken', 'beef', 'steak', 'pork', 'turkey', 'tofu', 'tempeh', 'salmon', 'tuna', 'shrimp', 'fish', 'sausage', 'beans', 'lentils', 'chickpea', 'ground', 'mince', 'rotisserie', 'bacon', 'ham', 'egg'];
  var BREADISH = ['bread', 'bagel', 'toast', 'roll', 'bun', 'tortilla', 'wrap', 'pita'];

  var MEAL_RULES = [
    { slots: [['egg'], BREADISH],
      title: function (p) { return /tortilla|wrap|pita/.test(p[1]) ? 'Breakfast wrap' : 'Egg toast'; },
      how: function (p) { return 'Cook the ' + p[0] + ' and pile onto toasted ' + p[1] + '. Hot sauce if you’ve got it.'; } },
    { slots: [['tortilla', 'wrap'], ['cheese']],
      title: function () { return 'Cheesy quesadilla'; },
      how: function (p) { return 'Stuff the ' + p[0] + ' with ' + p[1] + ', fold, and toast in a pan until melty.'; } },
    { slots: [['tuna'], ['bread', 'tortilla', 'cracker', 'crackers', 'pasta', 'rice']],
      title: function (p) { return 'Tuna on ' + p[1]; },
      how: function (p) { return 'Drain the ' + p[0] + ', pile it on the ' + p[1] + (/pasta|rice/.test(p[1]) ? '' : ' with mayo or a squeeze of lemon') + ', and eat.'; } },
    { slots: [['rice', 'tortilla'], ['beans', 'lentils', 'chickpea']],
      title: function () { return 'Rice and beans'; },
      how: function (p) { return 'Warm the ' + p[0] + ' and ' + p[1] + ' together — add salsa or cheese if you’ve got it.'; } },
    { slots: [['rice', 'quinoa', 'couscous', 'noodle', 'ramen', 'potato'], MEAT],
      title: function () { return 'Protein bowl'; },
      how: function (p) { return 'Warm up the ' + p[0] + ' and ' + p[1] + ', throw them in a bowl, and add sauce or anything fresh you’ve got.'; } },
    { slots: [['pasta', 'spaghetti', 'macaroni', 'noodle', 'ramen'], ['pasta sauce', 'sauce', 'pesto', 'tomato', 'cheese', 'tuna', 'chicken', 'beans', 'spinach', 'broccoli', 'butter', 'veggie', 'veggie', 'frozen veg', 'peas', 'corn', 'beef', 'sausage']],
      title: function () { return 'Quick pasta'; },
      how: function (p) { return 'Boil the ' + p[0] + ', toss with ' + p[1] + ', and top with cheese or pepper.'; } },
    { slots: [['rice', 'noodle', 'ramen'], ['frozen veg', 'veggie', 'vegetable', 'broccoli', 'spinach', 'pepper', 'carrot', 'kale', 'onion', 'cabbage', 'mushroom', 'zucchini', 'peas', 'corn', 'green bean']],
      title: function () { return 'Veggie stir-fry'; },
      how: function (p) { return 'Fry the ' + p[1] + ' in a hot pan, add the ' + p[0] + ', and splash on soy sauce or whatever sauce you’ve got.'; } },
    { slots: [['lettuce', 'salad', 'spinach', 'kale', 'greens', 'tomato', 'cucumber', 'avocado', 'broccoli', 'carrot', 'pepper'], ['chicken', 'tuna', 'egg', 'beans', 'chickpea', 'tofu', 'cheese', 'salmon', 'shrimp', 'beef', 'steak', 'turkey', 'ham', 'bacon']],
      title: function () { return 'Big salad'; },
      how: function (p) { return 'Chop the ' + p[0] + ' and ' + p[1] + ', toss together, and hit it with oil, lemon or dressing.'; } },
    { slots: [BREADISH, ['peanut butter', 'pb', 'jam', 'jelly', 'honey', 'cheese', 'turkey', 'ham', 'chicken', 'tuna', 'egg', 'avocado', 'hummus', 'deli', 'salami', 'nutella', 'banana', 'bacon', 'lettuce']],
      title: function (p) { return /tortilla|wrap|pita/.test(p[0]) ? 'Quick wrap' : 'Sandwich'; },
      how: function (p) { return 'Stack the ' + p[1] + ' on the ' + p[0] + ' and press it together — toasted is even better.'; } },
    { slots: [['oats', 'oatmeal', 'porridge'], ['milk', 'yogurt', 'yoghurt', 'banana', 'berr', 'strawberr', 'blueberr', 'apple', 'peanut butter', 'pb', 'honey', 'protein powder', 'jam']],
      title: function () { return 'Oats'; },
      how: function (p) { return 'Cook the ' + p[0] + ' with ' + p[1] + ' — microwave or overnight in the fridge both work.'; } },
    { slots: [['yogurt', 'yoghurt', 'cottage cheese'], ['banana', 'berr', 'strawberr', 'blueberr', 'fruit', 'apple', 'granola', 'oats', 'honey', 'peanut butter', 'pb', 'mango', 'peach', 'pineapple', 'cereal']],
      title: function () { return 'Yogurt bowl'; },
      how: function (p) { return 'Spoon the ' + p[0] + ' into a bowl and top with ' + p[1] + '.'; } },
    { slots: [['milk', 'yogurt', 'yoghurt', 'juice', 'oat milk', 'almond milk'], ['banana', 'berr', 'strawberr', 'blueberr', 'mango', 'peach', 'pineapple', 'fruit', 'avocado', 'peanut butter', 'pb', 'oats', 'protein powder', 'spinach']],
      title: function () { return 'Blender smoothie'; },
      how: function (p) { return 'Blend the ' + p[0] + ' with ' + p[1] + ' and drink it down.'; } },
    { slots: [['cereal', 'granola'], ['milk', 'yogurt', 'yoghurt']],
      title: function () { return 'Cereal'; },
      how: function (p) { return 'Bowl, ' + p[0] + ', ' + p[1] + ' — done in thirty seconds.'; } },
    { slots: [['potato'], ['cheese', 'butter', 'beans', 'salsa', 'chicken', 'beef', 'tuna', 'yogurt', 'yoghurt', 'cottage cheese', 'broccoli', 'egg', 'bacon', 'ham', 'corn']],
      title: function () { return 'Loaded baked potato'; },
      how: function (p) { return 'Microwave the ' + p[0] + ' until soft, split it, and pile on ' + p[1] + '.'; } },
    { slots: [MEAT, ['rice', 'pasta', 'bread', 'tortilla', 'potato', 'quinoa', 'couscous', 'crackers', 'cracker', 'noodle', 'banana', 'apple', 'berr', 'salad', 'spinach', 'tomato', 'avocado', 'veggie', 'frozen veg', 'fruit', 'peas', 'corn']],
      title: function () { return 'Simple plate'; },
      how: function (p) { return 'Put the ' + p[0] + ' and ' + p[1] + ' on a plate and call it a meal.'; } },
    { slots: [['cheese', 'peanut butter', 'pb', 'hummus', 'avocado', 'banana', 'apple', 'berr', 'yogurt', 'yoghurt', 'crackers', 'cracker', 'bread', 'milk', 'nuts', 'almonds', 'trail mix', 'granola', 'carrot', 'cucumber', 'pepper'], ['cheese', 'peanut butter', 'pb', 'hummus', 'avocado', 'banana', 'apple', 'berr', 'yogurt', 'yoghurt', 'crackers', 'cracker', 'bread', 'milk', 'nuts', 'almonds', 'trail mix', 'granola', 'carrot', 'cucumber', 'pepper', 'honey', 'jam']],
      title: function () { return 'No-cook snack plate'; },
      how: function (p) { return 'Throw the ' + p[0] + ' and ' + p[1] + ' on a plate — no cooking, just eating.'; } }
  ];

  function matchRule(rule, items) {
    var used = Object.create(null);
    var picks = [];
    for (var s = 0; s < rule.slots.length; s++) {
      var found = findItem(items, rule.slots[s], used);
      if (!found) return null;
      used[found] = true;
      picks.push(found);
    }
    return picks;
  }

  function analyzeHome() {
    var items = pantry.slice();
    var hasProtein = !!findItem(items, GROUPS.protein);
    var hasCarb = !!findItem(items, GROUPS.carb);
    var hasProduce = !!findItem(items, GROUPS.produce);
    var enough = hasProtein && (hasCarb || hasProduce);
    var ideas = [];
    for (var i = 0; i < MEAL_RULES.length; i++) {
      var picks = matchRule(MEAL_RULES[i], items);
      if (!picks) continue;
      var lower = picks.map(function (x) { return x.toLowerCase(); });
      var title = MEAL_RULES[i].title(lower);
      if (ideas.some(function (x) { return x.title === title; })) continue;
      ideas.push({ title: title, how: MEAL_RULES[i].how(lower) });
      if (ideas.length >= 3) break;
    }
    var missing = [];
    if (!hasProtein) missing.push('a protein (eggs, chicken, beans, yogurt…)');
    if (!hasCarb && !hasProduce) missing.push('a carb or something fresh (rice, bread, pasta, fruit…)');
    else if (!hasCarb) missing.push('a carb (rice, bread, pasta, tortillas…)');
    return { items: items, enough: enough, ideas: ideas, missing: missing };
  }

  /* ======================================================================
     5. "What should I eat now" — home first, then nearby via maps links
     ====================================================================== */
  var eatBtn = $('#eatnow-btn');
  var eatBtnText = $('#eatnow-btn-text');
  var eatStatus = $('#eatnow-status');
  var eatResults = $('#eatnow-results');
  var homeCard = $('#home-card');
  var nearby = $('#nearby');
  var nearbySummaryText = $('#nearby-summary-text');
  var nearbyWhere = $('#nearby-where');
  var mapEl = $('#map');
  var mapNote = $('#map-note');
  var placeList = $('#place-list');
  var cravingForm = $('#craving-form');
  var cravingInput = $('#craving-input');
  var fallbackForm = $('#fallback-form');
  var fallbackInput = $('#fallback-input');
  var fallbackErr = $('#fallback-err');

  var spot = null;       // {lat, lng, label}
  var craving = '';
  var eatBusy = false;
  var fallbackBusy = false;

  function ideasHtml(ideas) {
    return '<ol class="ideas">' + ideas.map(function (idea, i) {
      return '<li><span class="idea__num" aria-hidden="true">' + (i + 1) + '</span><div><strong>' + esc(idea.title) + '</strong><p>' + esc(idea.how) + '</p></div></li>';
    }).join('') + '</ol>';
  }

  function renderHomeCard() {
    var a = analyzeHome();
    if (a.enough) {
      homeCard.className = 'home-card home-card--yes';
      var html = '<p class="home-card__kicker">You’ve got enough at home</p>' +
        '<h3 class="home-card__title">Just go home and make it 🏠</h3>';
      if (a.ideas.length) {
        html += '<p class="home-card__copy">From the ' + a.items.length + (a.items.length === 1 ? ' thing' : ' things') + ' on your pantry list:</p>' + ideasHtml(a.ideas);
      } else {
        html += '<p class="home-card__copy">Put together a plate from what you listed: ' + esc(a.items.slice(0, 8).join(', ')) + '.</p>';
      }
      homeCard.innerHTML = html;
      return;
    }
    homeCard.className = 'home-card home-card--no';
    var no = '<p class="home-card__kicker">At home right now</p><h3 class="home-card__title">Not quite a full meal yet</h3>';
    if (!a.items.length) {
      no += '<p class="home-card__copy">Your pantry list is empty, so it’s hard to say. Add what you’ve got and Eat Up will tell you when it’s enough for a meal.</p>';
    } else {
      no += '<p class="home-card__copy">You’ve listed ' + a.items.length + (a.items.length === 1 ? ' thing' : ' things') + ', but it’s not enough for a full meal on its own.</p>';
      if (a.missing.length) no += '<p class="home-card__hint">Add ' + esc(a.missing.join(' and ')) + ' to unlock home meals.</p>';
      if (a.ideas.length) no += ideasHtml(a.ideas);
    }
    no += '<a class="home-card__link" href="#pantry">Update pantry &amp; fridge</a>';
    homeCard.innerHTML = no;
  }

  var RESTR_MAP = [
    [/vegetarian/i, 'vegetarian'],
    [/vegan/i, 'vegan'],
    [/gluten/i, 'gluten free'],
    [/dairy|lactose/i, 'dairy free'],
    [/nut|peanut/i, 'nut free'],
    [/shellfish|seafood/i, 'no shellfish'],
    [/halal/i, 'halal'],
    [/kosher/i, 'kosher'],
    [/pork/i, 'no pork'],
    [/beef/i, 'no beef']
  ];

  function restrictionQuery() {
    var out = [];
    profile.restrictions.forEach(function (r) {
      var t = r.trim();
      if (!t) return;
      var mapped = null;
      for (var i = 0; i < RESTR_MAP.length; i++) {
        if (RESTR_MAP[i][0].test(t)) { mapped = RESTR_MAP[i][1]; break; }
      }
      var q = mapped || t;
      if (!out.some(function (x) { return x.toLowerCase() === q.toLowerCase(); })) out.push(q);
    });
    return out.join(' ');
  }

  function mapsLinks(term, at) {
    var rq = restrictionQuery();
    var coord = at.lat.toFixed(4) + ',' + at.lng.toFixed(4);
    var gq = [term, rq, 'near ' + coord].filter(Boolean).join(' ');
    return {
      g: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(gq),
      a: 'https://maps.apple.com/?q=' + encodeURIComponent([term, rq].filter(Boolean).join(' ')) + '&ll=' + coord
    };
  }

  var EMOJI = [
    [/taco|burrito|mexic|chipotle|quesadilla/, '🌯'],
    [/pizza/, '🍕'],
    [/chicken|wing/, '🍗'],
    [/burger|beef|steak/, '🍔'],
    [/sushi|poke|fish|salmon|tuna/, '🍣'],
    [/salad|greens|veggie/, '🥗'],
    [/pasta|noodle|italian/, '🍝'],
    [/rice|teriyaki|stir/, '🍚'],
    [/smoothie|shake|juice/, '🥤'],
    [/coffee|cafe|espresso/, '☕'],
    [/breakfast|egg|pancake/, '🍳'],
    [/sandwich|sub|deli/, '🥪'],
    [/soup/, '🍲'],
    [/grocery|market|store/, '🛒'],
    [/fast/, '🍟'],
    [/fruit|apple|banana/, '🍎'],
    [/oat|cereal|granola/, '🥣'],
    [/yogurt/, '🥛'],
    [/mediterr|hummus|falafel|gyro/, '🥙'],
    [/indian|curry/, '🍛'],
    [/thai|asian|chinese|ramen|pho/, '🍜']
  ];
  function emojiFor(term) {
    var t = String(term).toLowerCase();
    for (var i = 0; i < EMOJI.length; i++) if (EMOJI[i][0].test(t)) return EMOJI[i][1];
    return '🍽️';
  }

  function nearbyTerms() {
    var out = [];
    var seen = Object.create(null);
    function add(label, q, tag) {
      var k = String(q).toLowerCase().trim();
      if (!k || seen[k]) return;
      seen[k] = true;
      out.push({ label: label, q: String(q).trim(), tag: tag });
    }
    if (craving) add(craving, craving, 'craving');
    profile.likes.slice(0, 5).forEach(function (l) { add(l, l, 'like'); });
    add('Fast food', 'fast food', 'quick');
    add('Smoothie or shake', 'smoothie', 'quick');
    add('Sandwich shop', 'sandwich', 'quick');
    add('Grocery store', 'grocery store', 'grab');
    return out;
  }

  function mapLink(text, cls, href) {
    var a = document.createElement('a');
    a.className = cls;
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.appendChild(document.createTextNode(text + ' '));
    var s = document.createElement('span');
    s.setAttribute('aria-hidden', 'true');
    s.textContent = '↗';
    a.appendChild(s);
    return a;
  }

  function placeCard(term) {
    var links = mapsLinks(term.q, spot);
    var rq = restrictionQuery();
    var li = document.createElement('li');
    li.className = 'place-card';
    var top = document.createElement('div');
    top.className = 'place-card__top';
    var em = document.createElement('span');
    em.className = 'place-card__emoji';
    em.setAttribute('aria-hidden', 'true');
    em.textContent = emojiFor(term.q);
    var info = document.createElement('div');
    var h3 = document.createElement('h3');
    h3.className = 'place-card__name';
    h3.textContent = term.label;
    var p = document.createElement('p');
    p.className = 'place-card__tag';
    var tagText = term.tag === 'like' ? 'Matches your likes' : term.tag === 'grab' ? 'Grab & go' : term.tag === 'craving' ? 'Your craving' : 'Quick bite';
    p.textContent = tagText + (rq ? ' · ' + rq : '');
    info.appendChild(h3);
    info.appendChild(p);
    top.appendChild(em);
    top.appendChild(info);
    var row = document.createElement('div');
    row.className = 'place-card__links';
    row.appendChild(mapLink('Google Maps', 'btn-map btn-map--g', links.g));
    row.appendChild(mapLink('Apple Maps', 'btn-map btn-map--a', links.a));
    li.appendChild(top);
    li.appendChild(row);
    return li;
  }

  function renderNearby() {
    if (!spot) return;
    placeList.innerHTML = '';
    nearbyTerms().forEach(function (t) { placeList.appendChild(placeCard(t)); });
  }

  /* ---- Leaflet map (loaded only when needed) ---- */
  var map = null;
  var markerLayer = null;
  var leafletPromise = null;

  function loadLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (leafletPromise) return leafletPromise;
    leafletPromise = new Promise(function (resolve, reject) {
      var css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(css);
      var s = document.createElement('script');
      s.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      s.async = true;
      s.onload = function () { window.L ? resolve(window.L) : reject(new Error('leaflet')); };
      s.onerror = function () { reject(new Error('leaflet')); };
      document.head.appendChild(s);
    });
    return leafletPromise;
  }

  function showMap(lat, lng) {
    loadLeaflet().then(function (L) {
      mapEl.hidden = false;
      if (!map) {
        map = L.map(mapEl, { scrollWheelZoom: false }).setView([lat, lng], 14);
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        }).addTo(map);
      }
      if (markerLayer) { map.removeLayer(markerLayer); markerLayer = null; }
      markerLayer = L.layerGroup().addTo(map);
      L.circle([lat, lng], {
        radius: 1609, color: '#E8552A', weight: 2, dashArray: '6 8',
        fillColor: '#E8552A', fillOpacity: 0.08
      }).addTo(markerLayer);
      L.circleMarker([lat, lng], {
        radius: 9, color: '#FFFFFF', weight: 3, fillColor: '#E8552A', fillOpacity: 1
      }).addTo(markerLayer);
      map.setView([lat, lng], 14);
      mapNote.hidden = false;
      mapNote.textContent = 'You’re the dot. The dashed ring is about a mile — a quick bite radius. Map © OpenStreetMap.';
      setTimeout(function () { try { map.invalidateSize(); } catch (e) {} }, 120);
    }).catch(function () {
      mapEl.hidden = true;
      mapNote.hidden = false;
      mapNote.textContent = 'The map couldn’t load right now — the map links below still work.';
    });
  }

  nearby.addEventListener('toggle', function () {
    if (nearby.open && map) setTimeout(function () { try { map.invalidateSize(); } catch (e) {} }, 60);
  });

  /* ---- Location ---- */
  function locate() {
    return new Promise(function (resolve, reject) {
      if (!navigator.geolocation) {
        var err = new Error('no-geo');
        err.code = 0;
        reject(err);
        return;
      }
      navigator.geolocation.getCurrentPosition(
        function (pos) { resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }); },
        function (e) { reject(e); },
        { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 }
      );
    });
  }

  function showNearby() {
    if (!spot) return;
    var a = analyzeHome();
    nearby.hidden = false;
    nearby.open = !a.enough;
    nearbySummaryText.textContent = a.enough ? 'Rather go out? Show places nearby' : 'Places nearby';
    nearbyWhere.textContent = spot.label ? 'Around ' + spot.label : 'Around your location';
    renderNearby();
    showMap(spot.lat, spot.lng);
  }

  function onEatNow() {
    if (eatBusy) return;
    eatBusy = true;
    eatBtn.disabled = true;
    eatBtnText.textContent = 'Finding you…';
    eatStatus.textContent = 'Checking your location and what’s around…';
    eatResults.hidden = false;
    fallbackForm.hidden = true;
    fallbackErr.hidden = true;
    renderHomeCard();

    locate().then(function (pos) {
      spot = { lat: pos.lat, lng: pos.lng, label: '' };
      eatStatus.textContent = '';
      showNearby();
      eatResults.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }).catch(function (err) {
      spot = null;
      nearby.hidden = true;
      fallbackForm.hidden = false;
      eatStatus.textContent = (err && err.code === 1)
        ? 'Location is turned off for this page. No problem — type your town or neighborhood below.'
        : 'Couldn’t get your location. Try again, or type your town or neighborhood below.';
      eatResults.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }).then(function () {
      eatBusy = false;
      eatBtn.disabled = false;
      eatBtnText.textContent = 'What should I eat now';
    });
  }
  eatBtn.addEventListener('click', onEatNow);

  cravingForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var v = cravingInput.value.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!v) { cravingInput.focus(); return; }
    craving = v;
    cravingInput.value = '';
    renderNearby();
  });

  fallbackForm.addEventListener('submit', function (e) {
    e.preventDefault();
    if (fallbackBusy) return;
    var q = fallbackInput.value.replace(/\s+/g, ' ').trim();
    fallbackErr.hidden = true;
    if (!q) {
      fallbackErr.textContent = 'Type a town or neighborhood first.';
      fallbackErr.hidden = false;
      return;
    }
    fallbackBusy = true;
    var btn = fallbackForm.querySelector('button');
    btn.disabled = true;
    fetch('https://geocoding-api.open-meteo.com/v1/search?name=' + encodeURIComponent(q) + '&count=1&language=en&format=json')
      .then(function (res) {
        if (!res.ok) throw new Error('net');
        return res.json();
      })
      .then(function (data) {
        var r = data && data.results && data.results[0];
        if (!r) {
          fallbackErr.textContent = 'Couldn’t find “' + q + '”. Try a nearby town name.';
          fallbackErr.hidden = false;
          return;
        }
        spot = {
          lat: r.latitude,
          lng: r.longitude,
          label: [r.name, r.admin1].filter(Boolean).join(', ')
        };
        eatStatus.textContent = '';
        fallbackForm.hidden = true;
        showNearby();
        eatResults.scrollIntoView({ behavior: 'smooth', block: 'start' });
      })
      .catch(function () {
        fallbackErr.textContent = 'Couldn’t look that up — check your signal and try again.';
        fallbackErr.hidden = false;
      })
      .then(function () {
        fallbackBusy = false;
        btn.disabled = false;
      });
  });

  /* ======================================================================
     6. Fridge & pantry photos — crew-only, via ringler SDK
     ====================================================================== */
  var R = window.ringler || null;
  var photoGate = $('#photo-gate');
  var photoGateText = $('#photo-gate-text');
  var photoUploader = $('#photo-uploader');
  var photoCamera = $('#photo-camera');
  var photoLibrary = $('#photo-library');
  var photoStatus = $('#photo-status');
  var photoPending = $('#photo-pending');
  var photoGrid = $('#photo-grid');
  var photoEmpty = $('#photo-empty');
  var photoBusy = false;

  function setPending(n) {
    n = Number(n) || 0;
    photoPending.hidden = !n;
    photoPending.textContent = n ? n + ' waiting for signal' : '';
  }

  function refreshPhotos() {
    if (!R || !R.crew) return Promise.resolve();
    return Promise.resolve(R.list('pantry')).then(function (res) {
      var recs = (res && Array.isArray(res.records) ? res.records : []).slice().sort(function (a, b) {
        return String(b._created || '').localeCompare(String(a._created || ''));
      });
      photoGrid.innerHTML = '';
      photoEmpty.hidden = recs.length > 0;
      var chain = Promise.resolve();
      recs.forEach(function (rec) {
        chain = chain.then(function () {
          var li = document.createElement('li');
          li.className = 'photo-card';
          var del = document.createElement('button');
          del.type = 'button';
          del.className = 'photo-del';
          del.setAttribute('aria-label', 'Delete photo');
          del.textContent = '✕';
          del.addEventListener('click', function () { deletePhoto(rec, del); });

          var ph = document.createElement('div');
          ph.className = 'photo-card__ph';
          ph.textContent = 'Photo will appear once it syncs';
          li.appendChild(ph);
          li.appendChild(del);
          photoGrid.appendChild(li);

          if (!rec.photo) return null;
          return Promise.resolve(R.photoUrl(rec.photo)).then(function (url) {
            if (!url) return;
            var img = document.createElement('img');
            img.alt = 'Fridge or pantry photo';
            img.loading = 'lazy';
            img.src = url;
            img.onload = function () { if (ph.parentNode) ph.parentNode.removeChild(ph); };
            li.appendChild(img);
          }).catch(function () {});
        });
      });
      return chain;
    }).catch(function (e) {
      photoStatus.textContent = 'Couldn’t load your photos. ' + (e && e.message ? e.message : 'Try again in a moment.');
    });
  }

  function deletePhoto(rec, btn) {
    var id = rec && rec.id;
    if (!id) {
      photoStatus.textContent = 'That photo hasn’t synced yet — it will clear on its own once it does.';
      return;
    }
    btn.disabled = true;
    Promise.resolve(R.remove('pantry', id)).then(function () {
      photoStatus.textContent = 'Photo deleted.';
      return refreshPhotos();
    }).catch(function (e) {
      btn.disabled = false;
      photoStatus.textContent = 'Couldn’t delete that photo. ' + (e && e.message ? e.message : 'Try again.');
    });
  }

  function handlePhoto(file) {
    if (!file || photoBusy) return Promise.resolve();
    if (!R || typeof R.upload !== 'function' || typeof R.add !== 'function') {
      photoStatus.textContent = 'Photo upload isn’t available right now.';
      return Promise.resolve();
    }
    photoBusy = true;
    photoStatus.textContent = 'Saving photo…';
    return Promise.resolve(R.upload(file)).then(function (up) {
      var ref = up && (up.id || up.local);
      if (!ref) throw new Error('No photo reference came back.');
      return Promise.resolve(R.add('pantry', { photo: ref })).then(function (added) {
        var queued = !!(up && up.queued) || !!(added && added.queued);
        photoStatus.textContent = queued
          ? 'Saved on this phone — it’ll sync when you have signal.'
          : 'Photo saved to your fridge wall.';
        return refreshPhotos();
      });
    }).catch(function (e) {
      photoStatus.textContent = 'Couldn’t save that photo. ' + (e && e.message ? e.message : 'Try again.');
    }).then(function () { photoBusy = false; });
  }

  function bindPhotoInput(input) {
    input.addEventListener('change', function () {
      var files = Array.prototype.slice.call(input.files || []);
      input.value = '';
      var chain = Promise.resolve();
      files.forEach(function (f) { chain = chain.then(function () { return handlePhoto(f); }); });
    });
  }
  bindPhotoInput(photoCamera);
  bindPhotoInput(photoLibrary);

  function initPhotos() {
    if (!R) {
      photoGate.hidden = false;
      photoGateText.innerHTML = '<strong>Photo storage isn’t available right now.</strong> Your typed list below still works on this phone.';
      return;
    }
    if (!R.crew) {
      photoGate.hidden = false; // default copy: ask the owner for your crew link
      return;
    }
    photoGate.hidden = true;
    photoUploader.hidden = false;
    if (typeof R.on === 'function') {
      try {
        R.on('sync', function (info) {
          setPending(info && typeof info.pending === 'number' ? info.pending : 0);
        });
      } catch (e) {}
    }
    if (typeof R.pending === 'function') {
      Promise.resolve(R.pending()).then(function (p) {
        var n = typeof p === 'number' ? p : (p && typeof p.pending === 'number' ? p.pending : 0);
        setPending(n);
      }).catch(function () {});
    }
    refreshPhotos();
  }

  /* ======================================================================
     7. Install prompt
     ====================================================================== */
  var deferredPrompt = null;
  var installCard = $('#install-card');
  var installBtn = $('#install-btn');
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredPrompt = e;
    installCard.hidden = false;
  });
  installBtn.addEventListener('click', function () {
    if (!deferredPrompt) { installCard.hidden = true; return; }
    deferredPrompt.prompt();
    Promise.resolve(deferredPrompt.userChoice).catch(function () {}).then(function () {
      deferredPrompt = null;
      installCard.hidden = true;
    });
  });
  window.addEventListener('appinstalled', function () { installCard.hidden = true; });

  /* ======================================================================
     Boot
     ====================================================================== */
  renderProfile();
  renderPantry();
  initPhotos();
})();
