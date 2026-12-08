// SPDX-License-Identifier: AGPL-3.0-only
#include "rpclistmodel.h"

#include <QDebug>

#include "rpcclient.h"

RpcListModel::RpcListModel(QObject *parent)
    : QAbstractListModel(parent)
    , m_searchFields(QStringList() << QStringLiteral("name") << QStringLiteral("identity"))
{
    connect(this, &RpcListModel::searchFieldsChanged, this, &RpcListModel::refilter);
}

int RpcListModel::rowCount(const QModelIndex &parent) const
{
    return parent.isValid() ? 0 : m_rows.size();
}

QVariant RpcListModel::data(const QModelIndex &index, int role) const
{
    if (role != ItemRole || !index.isValid() || index.row() >= m_rows.size()) {
        return QVariant();
    }
    return m_items.at(m_rows.at(index.row()));
}

QHash<int, QByteArray> RpcListModel::roleNames() const
{
    QHash<int, QByteArray> roles;
    roles.insert(ItemRole, "item");
    return roles;
}

QObject *RpcListModel::client() const
{
    return m_rpc.data();
}

void RpcListModel::setClient(QObject *client)
{
    RpcClient *rpc = qobject_cast<RpcClient *>(client);
    if (rpc != m_rpc) {
        m_rpc = rpc;
        emit clientChanged();
    }
}

QVariantList RpcListModel::items() const
{
    return m_items;
}

void RpcListModel::setItems(const QVariantList &items)
{
    m_items = items;
    refilter();
    emit itemsChanged();
}

QString RpcListModel::query() const
{
    return m_query;
}

void RpcListModel::setQuery(const QString &query)
{
    if (query != m_query) {
        m_query = query;
        refilter();
        emit queryChanged();
    }
}

bool RpcListModel::loading() const
{
    return m_loading;
}

QString RpcListModel::error() const
{
    return m_error;
}

QVariantMap RpcListModel::get(int row) const
{
    return row >= 0 && row < m_rows.size() ? m_items.at(m_rows.at(row)).toMap() : QVariantMap();
}

bool RpcListModel::matches(const QVariantMap &item) const
{
    const QString query = m_query.trimmed();
    if (query.isEmpty()) {
        return true;
    }
    for (const QString &field : m_searchFields) {
        if (item.value(field).toString().contains(query, Qt::CaseInsensitive)) {
            return true;
        }
    }
    return false;
}

void RpcListModel::refilter()
{
    const int before = m_rows.size();
    beginResetModel();
    m_rows.clear();
    for (int i = 0; i < m_items.size(); i++) {
        if (matches(m_items.at(i).toMap())) {
            m_rows.append(i);
        }
    }
    endResetModel();
    if (m_rows.size() != before) {
        emit countChanged();
    }
}

void RpcListModel::reload()
{
    if (m_rpc.isNull() || m_method.isEmpty()) {
        qWarning() << "RpcListModel: no client or method";
        return;
    }
    m_loading = true;
    emit loadingChanged();
    QPointer<RpcListModel> self(this);
    const QString method = m_method;
    m_rpc->call(method, m_params, [self, method](const QVariant &error, const QVariant &result) {
        if (self.isNull()) {
            return;
        }
        self->m_loading = false;
        emit self->loadingChanged();
        const QString text = error.isNull() ? QString() : RpcClient::describeError(error);
        if (text != self->m_error) {
            self->m_error = text;
            emit self->errorChanged();
        }
        if (!error.isNull()) {
            qWarning() << method << "failed:" << error.toMap().value(QStringLiteral("message"));
            return;
        }
        if (result.type() == QVariant::List) {
            self->setItems(result.toList());
        }
        emit self->result(result);
    });
}
