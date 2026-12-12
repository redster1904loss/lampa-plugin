(function () {
    'use strict';

    var MAX_SIZE_BYTES = 10 * 1024 * 1024 * 1024; // Лимит 10 ГБ

    // Приоритетные студии и типы озвучки (в порядке убывания приоритета)
    var TOP_STUDIOS = [
        'дубляж', 'лицензия', 'пифагор', 'red head sound', 'rhs', 'мосфильм', 'невафильм',
        'lostfilm', 'hdrezka', 'кубик в кубе', 'newstudio', 'alexfilm', 'jaskier',
        'tvshows', 'ams', 'collaps', 'субтитры'
    ];

    function getParserUrl() {
        // Берем активный URL из настроек Lampa (в т.ч. от плагина ByLampa JacRed)
        var url = Lampa.Storage.field('jackett_url') || 'jac.red';
        if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
        return url.replace(/\/$/, '');
    }

    function getApiKey() {
        return Lampa.Storage.field('jackett_key') || '';
    }

    function hasRussianAudio(title, tracker) {
        var t = title.toLowerCase();
        // Исключаем явно только иностранные релизы без русского языка
        if (/\b(eng|original|оригинал|no rus|без перевода)\b/.test(t) && !/\b(rus|рус|дубляж|mvo|dvo|avo)\b/.test(t)) {
            return false;
        }
        // На публичных JacRed почти все раздачи с русским, но проверяем маркеры озвучки
        return true;
    }

    function getStudioScore(title) {
        var t = title.toLowerCase();
        var score = 0;

        // Бонус за официальный дубляж и многоголоску
        if (/дубляж|лицензия|\bдб\b|\bdub\b/.test(t)) score += 50;
        else if (/многоголос|\bmvo\b|\bпм\b/.test(t)) score += 30;
        else if (/двухголос|\bdvo\b/.test(t)) score += 15;

        // Бонус за известные студии
        for (var i = 0; i < TOP_STUDIOS.length; i++) {
            if (t.indexOf(TOP_STUDIOS[i]) !== -1) {
                score += (40 - i); // Чем выше студия в списке, тем больше баллов
                break;
            }
        }

        // Штраф за одноголосый перевод или рекламу (1xbet и т.п.), если есть альтернативы
        if (/одноголос|\bavo\b/.test(t)) score -= 10;
        if (/1xbet|azino|ставка|букмекер/.test(t)) score -= 40;

        return score;
    }

    function filterAndRank(results, targetQuality, isSerial) {
        if (!results || !results.length) return [];

        var filtered = results.filter(function (item) {
            var title = (item.Title || '').toLowerCase();
            var size = item.Size || 0;
            var seeders = item.Seeders || 0;

            if (size <= 0 || size > MAX_SIZE_BYTES) return false;
            if (seeders < 2) return false; // Минимум 2 сида, чтобы не зависло
            if (/camrip|\bts\b|telesync|telecine|screener|\bscr\b/.test(title)) return false;
            if (!hasRussianAudio(title, item.Tracker)) return false;

            // Проверка качества
            if (targetQuality === 1080) {
                var is1080 = /1080p|1080i|fhd|full\s?hd/.test(title) || item.Quality === 1080;
                if (!is1080) return false;
            } else if (targetQuality === 720) {
                var is720 = /720p|\bhd\b|hdrip|web-dl\s?720/.test(title) || item.Quality === 720;
                if (!is720) return false;
            }

            // Для сериалов отсеиваем одиночные серии, если есть полные сезоны (если файл > 1.5 ГБ)
            if (isSerial && /\bs\d{1,2}e\d{1,2}\b|\b\d{1,2}\s?серия\b/.test(title) && !/сезон|season|01-\d{2}|1-\d{2}/.test(title)) {
                return false;
            }

            return true;
        });

        // Сортируем по комбинации: рейтинг студии/озвучки + количество сидов
        filtered.sort(function (a, b) {
            var scoreA = getStudioScore(a.Title || '') + Math.min((a.Seeders || 0), 100) * 0.5;
            var scoreB = getStudioScore(b.Title || '') + Math.min((b.Seeders || 0), 100) * 0.5;
            return scoreB - scoreA;
        });

        return filtered;
    }

    function searchAndPlay(movie) {
        var isSerial = Boolean(movie.name || movie.first_air_date || movie.number_of_seasons);
        Lampa.Noty.show('Поиск: ' + (isSerial ? 'сериал' : 'фильм') + ' (1080p, рус. студия)...');

        var parserUrl = getParserUrl();
        var apiKey = getApiKey();
        var title = movie.title || movie.name || '';
        var origTitle = movie.original_title || movie.original_name || '';
        var year = (movie.release_date || movie.first_air_date || '').slice(0, 4);

        var searchQuery = title + (isSerial ? ' сезон 1' : (year ? ' ' + year : ''));
        var requestUrl = parserUrl + '/api/v2.0/indexers/all/results?apikey=' + apiKey + '&Query=' + encodeURIComponent(searchQuery);

        // Специфичные параметры для ByLampa JacRed
        requestUrl += '&title=' + encodeURIComponent(title);
        if (origTitle) requestUrl += '&title_original=' + encodeURIComponent(origTitle);
        if (year) requestUrl += '&year=' + year;
        if (isSerial) requestUrl += '&is_serial=1';

        $.ajax({
            url: requestUrl,
            type: 'GET',
            dataType: 'json',
            timeout: 15000,
            success: function (data) {
                var results = data.Results || data || [];

                // 1. Сначала ищем 1080p
                var bestList = filterAndRank(results, 1080, isSerial);
                var chosenQuality = '1080p';

                // 2. Если 1080p нет — берем резервный 720p
                if (!bestList.length) {
                    bestList = filterAndRank(results, 720, isSerial);
                    chosenQuality = '720p (резерв)';
                }

                if (!bestList.length) {
                    Lampa.Noty.show('Подходящих раздач (1080p/720p до 10 ГБ) не найдено');
                    return;
                }

                var best = bestList[0];
                var magnet = best.MagnetUri || best.Link;

                if (!magnet) {
                    Lampa.Noty.show('Ошибка: у раздачи нет magnet-ссылки');
                    return;
                }

                var sizeGb = (best.Size / (1024 * 1024 * 1024)).toFixed(2);
                Lampa.Noty.show('Запуск [' + chosenQuality + ']: ' + sizeGb + ' ГБ | Сидов: ' + best.Seeders);

                Lampa.Torrent.start({
                    title: best.Title || title,
                    link: magnet,
                    poster: movie.poster_path ? Lampa.Api.img(movie.poster_path) : ''
                }, movie);
            },
            error: function () {
                Lampa.Noty.show('Ошибка ответа от ByLampa JacRed');
            }
        });
    }

    function startPlugin() {
        Lampa.Listener.follow('full', function (e) {
            if (e.type === 'complite') {
                var render = e.object.activity.render();
                var movie = e.data.movie;

                if (render.find('.view--auto-torrent').length) return;

                var btn = $('<div class="full-start__button selector view--auto-torrent" style="background: rgba(255,255,255,0.18);">' +
                    '<svg viewBox="0 0 24 24" fill="currentColor" style="width:1.4em;height:1.4em;margin-right:0.5em;"><path d="M8 5v14l11-7z"/></svg>' +
                    '<span>Смотреть сразу</span>' +
                '</div>');

                btn.on('hover:enter', function () {
                    searchAndPlay(movie);
                });

                render.find('.full-start__buttons').prepend(btn);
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
