(function () {
    'use strict';

    var MAX_SIZE_BYTES = 10 * 1024 * 1024 * 1024; // Лимит 10 ГБ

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

    function filterAndRank(results, targetQuality, isSerial) {
        if (!results || !results.length) return [];

        var filtered = results.filter(function (item) {
            var title = (item.Title || item.title || '').toLowerCase();
            var size = item.Size || item.size || 0;
            var seeders = item.Seeders || item.sid || item.seeders || 0;

            if (size <= 0 || size > MAX_SIZE_BYTES) return false;
            if (seeders < 2) return false;
            if (/camrip|\bts\b|telesync|telecine|screener|\bscr\b/.test(title)) return false;
            if (!hasRussianAudio(title)) return false;

            if (targetQuality === 1080) {
                var is1080 = /1080p|1080i|fhd|full\s?hd/.test(title) || item.Quality === 1080 || item.quality === 1080;
                if (!is1080) return false;
            } else if (targetQuality === 720) {
                var is720 = /720p|\bhd\b|hdrip|web-dl\s?720/.test(title) || item.Quality === 720 || item.quality === 720;
                if (!is720) return false;
            }

            if (isSerial && /\bs\d{1,2}e\d{1,2}\b|\b\d{1,2}\s?серия\b/.test(title) && !/сезон|season|01-\d{2}|1-\d{2}/.test(title)) {
                return false;
            }

            return true;
        });

        filtered.sort(function (a, b) {
            var titleA = a.Title || a.title || '';
            var titleB = b.Title || b.title || '';
            var sidA = a.Seeders || a.sid || a.seeders || 0;
            var sidB = b.Seeders || b.sid || b.seeders || 0;

            var scoreA = getStudioScore(titleA) + Math.min(sidA, 100) * 0.5;
            var scoreB = getStudioScore(titleB) + Math.min(sidB, 100) * 0.5;
            return scoreB - scoreA;
        });

        return filtered;
    }

    function processResults(rawResults, movie, isSerial) {
        var bestList = filterAndRank(rawResults, 1080, isSerial);
        var chosenQuality = '1080p';

        if (!bestList.length) {
            bestList = filterAndRank(rawResults, 720, isSerial);
            chosenQuality = '720p (резерв)';
        }

        if (!bestList.length) {
            Lampa.Noty.show('Подходящих раздач (1080p/720p до 10 ГБ) не найдено');
            return;
        }

        var best = bestList[0];
        var magnet = best.MagnetUri || best.magnet || best.Link || best.link;
        var bestTitle = best.Title || best.title || movie.title || movie.name || '';
        var bestSize = best.Size || best.size || 0;
        var bestSeeds = best.Seeders || best.sid || best.seeders || 0;

        if (!magnet) {
            Lampa.Noty.show('Ошибка: у раздачи нет magnet-ссылки');
            return;
        }

        var sizeGb = (bestSize / (1024 * 1024 * 1024)).toFixed(2);
        Lampa.Noty.show('Запуск [' + chosenQuality + ']: ' + sizeGb + ' ГБ | Сидов: ' + bestSeeds);

        var torrentElement = {
            Title: bestTitle,
            MagnetUri: magnet,
            Link: magnet,
            Size: bestSize,
            Seeders: bestSeeds,
            Tracker: best.Tracker || best.tracker || 'JacRed',
            size: sizeGb + ' GB',
            sid: bestSeeds,
            pir: best.Peers || best.pir || 0
        };

        try {
            Lampa.Torrent.start(torrentElement, movie);
        } catch (err) {
            Lampa.Noty.show('Ошибка запуска торрента: ' + err.message);
        }
    }

    function searchAndPlay(movie) {
        var isSerial = Boolean(movie.name || movie.first_air_date || movie.number_of_seasons);
        var title = movie.title || movie.name || '';
        var year = (movie.release_date || movie.first_air_date || '').slice(0, 4);
        var searchQuery = title + (isSerial ? ' сезон 1' : (year ? ' ' + year : ''));

        Lampa.Noty.show('Поиск лучшей раздачи (1080p, рус. студия)...');

        if (Lampa.Parser && typeof Lampa.Parser.get === 'function') {
            Lampa.Parser.get({
                search: searchQuery,
                movie: movie,
                page: 1
            }, function (data) {
                var results = (data && data.Results) ? data.Results : (Array.isArray(data) ? data : []);
                if (!results.length) {
                    Lampa.Noty.show('Парсер вернул пустой список');
                    return;
                }
                processResults(results, movie, isSerial);
            }, function () {
                Lampa.Noty.show('Ошибка встроенного парсера Lampa');
            });
        } else {
            Lampa.Noty.show('Модуль Lampa.Parser не найден');
        }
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
            searchAndPlay(movie);
        });

        buttonsContainer.prepend(btn);
    }

    function startPlugin() {
        Lampa.Listener.follow('full', function (e) {
            if (e.type === 'complite' || e.type === 'complete') {
                var render = e.object.activity.render();
                var movie = e.data.movie;
                addButton(render, movie);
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
