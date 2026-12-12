(function () {
    'use strict';

    var MAX_SIZE_BYTES = 10 * 1024 * 1024 * 1024; // Лимит 10 ГБ
    var autoSelectPending = false;
    var autoSelectIsSerial = false;

    var TOP_STUDIOS = [
        'дубляж', 'лицензия', 'пифагор', 'red head sound', 'rhs', 'мосфильм', 'невафильм',
        'lostfilm', 'hdrezka', 'кубик в кубе', 'newstudio', 'alexfilm', 'jaskier',
        'tvshows', 'ams', 'collaps', 'субтитры'
    ];

    function hasRussianAudio(title) {
        var t = title.toLowerCase();
        if (/\b(eng|original|оригинал|no rus|без перевода)\b/.test(t) && !/\b(rus|рус|дубляж|mvo|dvo|avo)\b/.test(t)) {
            return false;
        }
        return true;
    }

    function getStudioScore(title) {
        var t = title.toLowerCase();
        var score = 0;

        if (/дубляж|лицензия|\bдб\b|\bdub\b/.test(t)) score += 50;
        else if (/многоголос|\bmvo\b|\bпм\b/.test(t)) score += 30;
        else if (/двухголос|\bdvo\b/.test(t)) score += 15;

        for (var i = 0; i < TOP_STUDIOS.length; i++) {
            if (t.indexOf(TOP_STUDIOS[i]) !== -1) {
                score += (40 - i);
                break;
            }
        }

        if (/одноголос|\bavo\b/.test(t)) score -= 10;
        if (/1xbet|azino|ставка|букмекер/.test(t)) score -= 40;

        return score;
    }

    function filterAndRank(items, targetQuality, isSerial) {
        var filtered = items.filter(function (obj) {
            var title = (obj.title || '').toLowerCase();
            var size = obj.size || 0;
            var seeders = obj.seeders || 0;

            if (size <= 0 || size > MAX_SIZE_BYTES) return false;
            if (seeders < 2) return false;
            if (/camrip|\bts\b|telesync|telecine|screener|\bscr\b/.test(title)) return false;
            if (!hasRussianAudio(title)) return false;

            if (targetQuality === 1080) {
                if (!/1080p|1080i|fhd|full\s?hd/.test(title)) return false;
            } else if (targetQuality === 720) {
                if (!/720p|\bhd\b|hdrip|web-dl\s?720/.test(title)) return false;
            }

            if (isSerial && /\bs\d{1,2}e\d{1,2}\b|\b\d{1,2}\s?серия\b/.test(title) && !/сезон|season|01-\d{2}|1-\d{2}/.test(title)) {
                return false;
            }

            return true;
        });

        filtered.sort(function (a, b) {
            var scoreA = getStudioScore(a.title) + Math.min(a.seeders, 100) * 0.5;
            var scoreB = getStudioScore(b.title) + Math.min(b.seeders, 100) * 0.5;
            return scoreB - scoreA;
        });

        return filtered;
    }

    function parseSizeBytes(text) {
        var match = text.match(/([\d.,]+)\s*(gb|гб|mb|мб|tb|тб)/i);
        if (!match) return 0;
        var val = parseFloat(match[1].replace(',', '.'));
        var unit = match[2].toLowerCase();
        if (unit === 'tb' || unit === 'тб') return val * 1024 * 1024 * 1024 * 1024;
        if (unit === 'gb' || unit === 'гб') return val * 1024 * 1024 * 1024;
        if (unit === 'mb' || unit === 'мб') return val * 1024 * 1024;
        return 0;
    }

    function parseSeeders(text) {
        // Ищем число раздающих в блоке метаданных карточки торрента
        var match = text.match(/(?:раздают|сиды|seeders|сидов)[:\s]*(\d+)/i);
        if (match) return parseInt(match[1], 10);
        return 5; // Базовое значение, если текст оформлен иконкой
    }

    function tryClickBestTorrent(render) {
        var domItems = render.find('.torrent-item');
        if (!domItems.length) return false;

        var parsed = [];
        domItems.each(function () {
            var el = $(this);
            var fullText = el.text() || '';
            var titleText = el.find('.torrent-item__title').text() || fullText;
            var sizeText = el.find('.torrent-item__size').text() || fullText;
            var seedsText = el.find('.torrent-item__seeds').text() || fullText;

            var seedsNum = parseInt(seedsText.replace(/\D/g, ''), 10);
            if (isNaN(seedsNum)) seedsNum = parseSeeders(fullText);

            parsed.push({
                element: el,
                title: titleText.trim(),
                size: parseSizeBytes(sizeText),
                seeders: seedsNum
            });
        });

        var bestList = filterAndRank(parsed, 1080, autoSelectIsSerial);
        var qualityLabel = '1080p';

        if (!bestList.length) {
            bestList = filterAndRank(parsed, 720, autoSelectIsSerial);
            qualityLabel = '720p (резерв)';
        }

        if (!bestList.length) {
            Lampa.Noty.show('Подходящих раздач (1080p/720p до 10 ГБ) не найдено — выберите вручную');
            return true;
        }

        var best = bestList[0];
        var sizeGb = (best.size / (1024 * 1024 * 1024)).toFixed(2);
        Lampa.Noty.show('Выбрано [' + qualityLabel + ']: ' + sizeGb + ' ГБ | Сидов: ' + best.seeders);

        // Штатный клик по элементу списка Lampa (полностью исключает вылеты)
        setTimeout(function () {
            best.element.trigger('hover:enter');
        }, 250);

        return true;
    }

    function openAndAutoSelect(movie) {
        autoSelectPending = true;
        autoSelectIsSerial = Boolean(movie.name || movie.first_air_date || movie.number_of_seasons);

        var title = movie.title || movie.name || '';
        var year = (movie.release_date || movie.first_air_date || '').slice(0, 4);
        var searchQuery = title + (autoSelectIsSerial ? ' сезон 1' : (year ? ' ' + year : ''));

        Lampa.Noty.show('Открываем список и выбираем лучший 1080p...');

        // Открываем стандартную активность торрентов Lampa
        Lampa.Activity.push({
            url: '',
            title: 'Торренты',
            component: 'torrents',
            search: searchQuery,
            search_one: title,
            movie: movie,
            page: 1
        });
    }

    function addButton(render, movie) {
        if (!render || !movie || render.find('.view--auto-torrent').length) return;

        var buttonsContainer = render.find('.full-start-new__buttons, .full-start__buttons').first();
        if (!buttonsContainer.length) return;

        var btn = $('<div class="full-start__button selector view--auto-torrent" style="background: rgba(76, 175, 80, 0.35);">' +
            '<svg viewBox="0 0 24 24" fill="currentColor" style="width:1.4em;height:1.4em;"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>' +
            '<span>Авто 1080p</span>' +
        '</div>');

        btn.on('hover:enter click', function () {
            openAndAutoSelect(movie);
        });

        buttonsContainer.prepend(btn);
    }

    function startPlugin() {
        // 1. Добавляем кнопку в карточку фильма
        Lampa.Listener.follow('full', function (e) {
            if (e.type === 'complite' || e.type === 'complete') {
                var render = e.object.activity.render();
                var movie = e.data.movie;
                addButton(render, movie);
            }
        });

        // 2. Отслеживаем загрузку списка торрентов и делаем автовыбор
        Lampa.Listener.follow('activity', function (e) {
            if (e.type === 'start' && e.component === 'torrents' && autoSelectPending) {
                var render = e.object.activity.render();
                var attempts = 0;

                var waitTimer = setInterval(function () {
                    attempts++;
                    if (!autoSelectPending) {
                        clearInterval(waitTimer);
                        return;
                    }

                    if (tryClickBestTorrent(render)) {
                        autoSelectPending = false;
                        clearInterval(waitTimer);
                    } else if (attempts > 40) { // Таймаут 12 секунд
                        autoSelectPending = false;
                        clearInterval(waitTimer);
                    }
                }, 300);
            }
        });
    }

    if (window.appready) startPlugin();
    else {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') startPlugin();
        });
    }
})();
