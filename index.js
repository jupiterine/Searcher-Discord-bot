import express from 'express';
import { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, EmbedBuilder } from 'discord.js';

// Servidor de apoyo para Render
const app = express();
const port = process.env.PORT || 3000;

app.get('/', (req, res) => {
  res.status(200).send('Bot activo 24/7');
});

app.listen(port, '0.0.0.0', () => console.log(`Servidor escuchando en puerto ${port}`));

// Protecciones globales anti-caídas
process.on('unhandledRejection', (err) => console.error('Error capturado:', err));
process.on('uncaughtException', (err) => console.error('Excepción capturada:', err));

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

function normalizeText(text) {
  if (!text) return '';
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function formatDate(isoString) {
  if (!isoString) return '';
  const date = new Date(isoString);
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  return `${day}/${month}/${year}`;
}

async function fetchYouTube(query, excludedString, isTopicOnly = false) {
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) return { error: "Falta YOUTUBE_API_KEY en Render." };

  try {
    // Si se usa /topic, añadimos el término "Topic" a la consulta para afinar la búsqueda
    const searchQuery = isTopicOnly ? `${query} "Topic"` : query;

    const url = new URL("https://www.googleapis.com/youtube/v3/search");
    url.searchParams.set("part", "snippet");
    url.searchParams.set("type", "video");
    url.searchParams.set("maxResults", "15");
    url.searchParams.set("q", searchQuery);
    url.searchParams.set("key", apiKey);

    // Si es búsqueda de música Topic, filtramos por la categoría de Música (10)
    if (isTopicOnly) {
      url.searchParams.set("videoCategoryId", "10");
    }

    const res = await fetch(url.toString());
    const data = await res.json();

    if (!res.ok) {
      return { error: `Google API (${res.status}): ${data.error?.message || 'Error'}` };
    }

    const rawItems = data.items || [];
    const excludedTerms = excludedString ? excludedString.split(/[\s,]+/).filter(Boolean) : [];

    const filtered = rawItems
      .map(item => {
        if (!item.id?.videoId || !item.snippet?.title) return null;
        return {
          title: item.snippet.title,
          channel: item.snippet.channelTitle || 'Canal desconocido',
          publishedAt: item.snippet.publishedAt,
          thumbnail: item.snippet.thumbnails?.high?.url || item.snippet.thumbnails?.default?.url,
          url: `https://www.youtube.com/watch?v=${item.id.videoId}`
        };
      })
      .filter(Boolean)
      .filter(item => {
        if (excludedTerms.length === 0) return true;
        const cleanFull = normalizeText(`${item.title} ${item.channel}`);
        return !excludedTerms.some(term => {
          const cleanTerm = normalizeText(term);
          return cleanTerm && cleanFull.includes(cleanTerm);
        });
      })
      .slice(0, 5);

    return { results: filtered };
  } catch (err) {
    return { error: `Fallo de conexión: ${err.message}` };
  }
}

// 1. Comando habitual /video-search
const searchCommand = new SlashCommandBuilder()
  .setName('video-search')
  .setDescription('Busca hasta 5 vídeos en YouTube excluyendo palabras')
  .addStringOption(opt => 
    opt.setName('name')
      .setDescription('Término de búsqueda')
      .setRequired(true))
  .addStringOption(opt =>
    opt.setName('exclude')
      .setDescription('Palabras a excluir (separadas por espacio)'));

// 2. Nuevo comando /topic (Búsqueda exclusiva de canales Topic)
const topicCommand = new SlashCommandBuilder()
  .setName('topic')
  .setDescription('Busca vídeos únicamente en canales de música Topic (Tema)')
  .addStringOption(opt => 
    opt.setName('name')
      .setDescription('Nombre de la canción o artista')
      .setRequired(true))
  .addStringOption(opt =>
    opt.setName('exclude')
      .setDescription('Palabras a excluir (separadas por espacio)'));

client.once('ready', async () => {
  console.log(`Bot conectado como ${client.user.tag}`);
  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
  try {
    await rest.put(
      Routes.applicationCommands(client.user.id),
      { body: [searchCommand.toJSON(), topicCommand.toJSON()] }
    );
    console.log('Comandos /video-search y /topic registrados correctamente');
  } catch (e) {
    console.error('Error al registrar comandos:', e);
  }
});

client.on('interactionCreate', async interaction => {
  if (!interaction.isChatInputCommand()) return;

  const { commandName } = interaction;

  if (commandName === 'video-search' || commandName === 'topic') {
    await interaction.deferReply();

    try {
      const isTopic = commandName === 'topic';
      const name = interaction.options.getString('name');
      const exclude = interaction.options.getString('exclude');

      const data = await fetchYouTube(name, exclude, isTopic);

      const embedTitle = isTopic ? `🎵 Búsqueda Topic: "${name}"` : `🔍 Búsqueda: "${name}"`;
      const embed = new EmbedBuilder()
        .setTitle(embedTitle)
        .setColor('#FF0000'); // Rojo característico de YouTube

      if (data.error) {
        embed.addFields({ name: '🔴 YouTube', value: `⚠️ ${data.error}` });
      } else if (data.results && data.results.length > 0) {
        let text = '';
        data.results.forEach((item, index) => {
          const formattedDate = formatDate(item.publishedAt);
          const dateSnippet = formattedDate ? ` 🗓️ *${formattedDate}*` : '';
          
          // Muestra el título en negrita y la URL limpia en su propia línea para poder hacer Clic Derecho -> Copiar Enlace
          text += `**${index + 1}.** ${item.title}\n└ 👤 *${item.channel}*${dateSnippet}\n🔗 ${item.url}\n\n`;
        });

        const fieldTitle = isTopic ? '🎵 Top 5 Resultados Topic (Música)' : '🔴 Top 5 Resultados en YouTube';
        embed.addFields({ name: fieldTitle, value: text });
        
        // Pone la imagen en miniatura del primer vídeo en una esquina del cuadro
        if (data.results[0].thumbnail) {
          embed.setThumbnail(data.results[0].thumbnail);
        }

        embed.setFooter({ text: `Excluidas: ${exclude || 'Ninguna'} • Mostrando hasta 5 vídeos` });
      } else {
        embed.addFields({ name: '🔴 YouTube', value: 'No se encontraron vídeos que coincidan con el criterio.' });
      }

      await interaction.editReply({ embeds: [embed] });

    } catch (err) {
      console.error('Error en interacción:', err);
      await interaction.editReply(`Ocurrió un error inesperado: ${err.message}`);
    }
  }
});

client.on('debug', (info) => {
  if (info.includes('429') || info.includes('Session') || info.includes('Identifying') || info.includes('Heartbeat')) {
    console.log('[Discord]:', info);
  }
});

console.log('Intentando conectar con Discord...');
client.login(process.env.DISCORD_TOKEN)
  .then(() => console.log('Login aceptado por Discord'))
  .catch((err) => console.error('ERROR AL CONECTAR:', err));
