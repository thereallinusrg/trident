// SPDX-License-Identifier: AGPL-3.0-only
// A list from one RPC call, for the pages that show such a list with a search field: contacts, a group's members, the
// forward dialog (#60). The call's callback is native and guarded, so it never reaches a page that is gone
// (docs/decisions/0006).
// Each row's role `item` is the map from the result; `query` keeps the rows whose `searchFields` contain it.
#pragma once

#include <QAbstractListModel>
#include <QPointer>
#include <QStringList>
#include <QVariantList>
#include <QVariantMap>

class RpcClient;

class RpcListModel : public QAbstractListModel
{
    Q_OBJECT
    Q_PROPERTY(QObject *client READ client WRITE setClient NOTIFY clientChanged)
    Q_PROPERTY(QString method MEMBER m_method NOTIFY methodChanged)
    Q_PROPERTY(QVariantMap params MEMBER m_params NOTIFY paramsChanged)
    // A list result fills the model by itself; for anything else, `result`'s handler sets `items`.
    Q_PROPERTY(QVariantList items READ items WRITE setItems NOTIFY itemsChanged)
    Q_PROPERTY(QString query READ query WRITE setQuery NOTIFY queryChanged)
    Q_PROPERTY(QStringList searchFields MEMBER m_searchFields NOTIFY searchFieldsChanged)
    Q_PROPERTY(int count READ rowCount NOTIFY countChanged)
    Q_PROPERTY(bool loading READ loading NOTIFY loadingChanged)
    // The user's text for the last call's error (RpcClient::describeError), or empty.
    Q_PROPERTY(QString error READ error NOTIFY errorChanged)

public:
    enum Role { ItemRole = Qt::UserRole + 1 };

    explicit RpcListModel(QObject *parent = nullptr);

    int rowCount(const QModelIndex &parent = QModelIndex()) const override;
    QVariant data(const QModelIndex &index, int role) const override;
    QHash<int, QByteArray> roleNames() const override;

    QObject *client() const;
    void setClient(QObject *client);
    QVariantList items() const;
    void setItems(const QVariantList &items);
    QString query() const;
    void setQuery(const QString &query);
    bool loading() const;
    QString error() const;

    Q_INVOKABLE void reload();
    // The row's map, or an empty one.
    Q_INVOKABLE QVariantMap get(int row) const;

signals:
    void clientChanged();
    void methodChanged();
    void paramsChanged();
    void itemsChanged();
    void queryChanged();
    void searchFieldsChanged();
    void countChanged();
    void loadingChanged();
    void errorChanged();
    void result(const QVariant &result);

private:
    bool matches(const QVariantMap &item) const;
    void refilter();

    QPointer<RpcClient> m_rpc;
    QString m_method;
    QVariantMap m_params;
    QVariantList m_items;
    QList<int> m_rows; // indices into m_items that match the query
    QString m_query;
    QStringList m_searchFields;
    bool m_loading = false;
    QString m_error;
};
